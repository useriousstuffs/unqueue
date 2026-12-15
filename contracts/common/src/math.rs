//! Checked fixed-point helpers with explicit rounding.
//!
//! Every function is total on its documented domain: invalid inputs or results that
//! do not fit in `i128` return `None` instead of wrapping or panicking. Products are
//! evaluated in 256 bits so `a * b` can never overflow the intermediate.

use soroban_sdk::{Env, U256};

/// 10^`exp` for `exp <= 38`; `None` above.
pub fn pow10(exp: u32) -> Option<i128> {
    if exp > 38 {
        return None;
    }
    let mut value: i128 = 1;
    let mut i = 0u32;
    while i < exp {
        value = value.checked_mul(10)?;
        i += 1;
    }
    Some(value)
}

/// `floor(a * b / c)` for `a, b >= 0`, `c > 0`. `None` on invalid input or overflow.
pub fn mul_div_floor(env: &Env, a: i128, b: i128, c: i128) -> Option<i128> {
    if a < 0 || b < 0 || c <= 0 {
        return None;
    }
    let product = wide(env, a).mul(&wide(env, b));
    narrow(product.div(&wide(env, c)))
}

/// `ceil(a * b / c)` for `a, b >= 0`, `c > 0`. `None` on invalid input or overflow.
pub fn mul_div_ceil(env: &Env, a: i128, b: i128, c: i128) -> Option<i128> {
    if a < 0 || b < 0 || c <= 0 {
        return None;
    }
    let product = wide(env, a).mul(&wide(env, b));
    // product + (c - 1) < 2^254 + 2^127, well inside 256 bits.
    let bumped = product.add(&wide(env, c - 1));
    narrow(bumped.div(&wide(env, c)))
}

/// `floor(a * bps / 10_000)` for `a >= 0`.
pub fn bps_floor(env: &Env, a: i128, bps: u32) -> Option<i128> {
    mul_div_floor(env, a, bps as i128, 10_000)
}

/// `ceil(a * bps / 10_000)` for `a >= 0`.
pub fn bps_ceil(env: &Env, a: i128, bps: u32) -> Option<i128> {
    mul_div_ceil(env, a, bps as i128, 10_000)
}

fn wide(env: &Env, v: i128) -> U256 {
    debug_assert!(v >= 0);
    U256::from_u128(env, v as u128)
}

fn narrow(v: U256) -> Option<i128> {
    let raw: u128 = v.to_u128()?;
    i128::try_from(raw).ok()
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use soroban_sdk::Env;
    use std::vec::Vec;

    #[test]
    fn pow10_boundaries() {
        assert_eq!(pow10(0), Some(1));
        assert_eq!(pow10(7), Some(10_000_000));
        assert_eq!(
            pow10(38),
            Some(100_000_000_000_000_000_000_000_000_000_000_000_000)
        );
        assert_eq!(pow10(39), None);
    }

    #[test]
    fn mul_div_rounds_floor_and_ceil() {
        let env = Env::default();
        // 7 * 3 / 2 = 10.5
        assert_eq!(mul_div_floor(&env, 7, 3, 2), Some(10));
        assert_eq!(mul_div_ceil(&env, 7, 3, 2), Some(11));
        // exact division rounds the same way
        assert_eq!(mul_div_floor(&env, 10, 3, 2), Some(15));
        assert_eq!(mul_div_ceil(&env, 10, 3, 2), Some(15));
        // zero numerator
        assert_eq!(mul_div_floor(&env, 0, 3, 2), Some(0));
        assert_eq!(mul_div_ceil(&env, 0, 3, 2), Some(0));
        // tiny positive fraction: floor 0, ceil 1
        assert_eq!(mul_div_floor(&env, 1, 1, 3), Some(0));
        assert_eq!(mul_div_ceil(&env, 1, 1, 3), Some(1));
    }

    #[test]
    fn large_products_do_not_overflow_intermediate() {
        let env = Env::default();
        let big = i128::MAX / 4;
        // big * 10_000 fits i128 here, and the 256-bit path also handles bigger b.
        let got = mul_div_ceil(&env, big, 10_000, 10_000);
        assert_eq!(got, Some(big));
        // a * b would overflow i128 (a ≈ 2^125, b = 2^125) but divides back down.
        let a = 1i128 << 100;
        let b = 1i128 << 100;
        let c = 1i128 << 100;
        assert_eq!(mul_div_floor(&env, a, b, c), Some(b));
    }

    #[test]
    fn overflow_beyond_i128_returns_none() {
        let env = Env::default();
        assert_eq!(mul_div_floor(&env, i128::MAX, 2, 1), None);
        assert_eq!(mul_div_ceil(&env, i128::MAX, 2, 1), None);
    }

    #[test]
    fn invalid_domains_return_none() {
        let env = Env::default();
        assert_eq!(mul_div_floor(&env, -1, 2, 3), None);
        assert_eq!(mul_div_floor(&env, 1, -2, 3), None);
        assert_eq!(mul_div_floor(&env, 1, 2, 0), None);
        assert_eq!(mul_div_floor(&env, 1, 2, -1), None);
        assert_eq!(mul_div_ceil(&env, 1, 2, 0), None);
    }

    #[test]
    fn bps_helpers() {
        let env = Env::default();
        // 1.5 USDC at 500 bps (5%): floor 0.075, ceil 0.075 exact
        assert_eq!(bps_floor(&env, 15_000_000, 500), Some(750_000));
        assert_eq!(bps_ceil(&env, 15_000_000, 500), Some(750_000));
        // 1 base unit at 1 bps: floor 0, ceil 1
        assert_eq!(bps_floor(&env, 1, 1), Some(0));
        assert_eq!(bps_ceil(&env, 1, 1), Some(1));
    }

    #[test]
    fn floor_ceil_differ_by_at_most_one() {
        let env = Env::default();
        let values: Vec<i128> = std::vec![0, 1, 2, 3, 7, 9, 10, 999, 1_000_000, 12_345_678_901];
        let divisors: Vec<i128> = std::vec![1, 2, 3, 7, 10, 9_999, 10_000, 123_456, 1_000_000_000];
        for a in values.iter() {
            for b in [1i128, 3, 500, 333, 10_000].iter() {
                for c in divisors.iter() {
                    let f = mul_div_floor(&env, *a, *b, *c).unwrap();
                    let k = mul_div_ceil(&env, *a, *b, *c).unwrap();
                    assert!(f <= k);
                    assert!(k - f <= 1);
                }
            }
        }
    }
}
