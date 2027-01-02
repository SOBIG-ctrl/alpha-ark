//! Memory interface for Node (live/gen.mjs): alloc(n) → a buffer, load(ptr, n) ← the bundle, respond(ptr, n) ← a request as JSON;
//! the reply's bytes are at result_ptr() / result_len().
#![allow(dead_code)]
pub mod jsv { include!(concat!(env!("OUT_DIR"), "/jsv.rs")); }
pub mod lpfeat { include!(concat!(env!("OUT_DIR"), "/lpfeat.rs")); }
pub mod gen { include!(concat!(env!("OUT_DIR"), "/gen.rs")); }
pub mod version { pub fn version() -> String { "act3autochess@V3_1_1".into() } }

use std::cell::RefCell;
thread_local! {
    static BUNDLE: RefCell<Vec<u8>> = const { RefCell::new(vec![]) };
    static GEN: RefCell<Option<gen::GenRs>> = const { RefCell::new(None) };
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(vec![]) };
}
pub fn bundle() -> Vec<u8> { BUNDLE.with(|b| std::mem::take(&mut *b.borrow_mut())) }

pub struct NoClock;
impl NoClock { pub fn elapsed(&self) -> std::time::Duration { std::time::Duration::ZERO } }

/// a fused multiply-add through f64: the product is exact there, so only the sum rounds before the last rounding
pub trait Fma { fn fma_(self, b: Self, c: Self) -> Self; }
impl Fma for f32 { #[inline(always)] fn fma_(self, b: f32, c: f32) -> f32 { (self as f64 * b as f64 + c as f64) as f32 } }

/// acc_j += Σ_k x_k · w_kj for one row and one 16-column panel; the relaxed madd is the CPU's FMA where it has one
#[cfg(target_arch = "wasm32")]
#[inline(always)]
pub fn panel(x: &[f32], w: &[f32], acc: &mut [f32; 16]) {
    use core::arch::wasm32::*;
    assert!(w.len() >= x.len() * 16);
    unsafe {
        let mut a = [f32x4_splat(0.0); 4];
        let mut wp = w.as_ptr();
        for &v in x {
            let v = f32x4_splat(v);
            for (c, a) in a.iter_mut().enumerate() { *a = f32x4_relaxed_madd(v, v128_load(wp.add(4 * c) as *const v128), *a); }
            wp = wp.add(16);
        }
        for (c, a) in a.iter().enumerate() { v128_store(acc.as_mut_ptr().add(4 * c) as *mut v128, *a); }
    }
}

fn put(s: String) -> u32 { let b = s.into_bytes(); let n = b.len() as u32; OUT.with(|o| *o.borrow_mut() = b); n }

#[no_mangle] pub extern "C" fn alloc(n: usize) -> *mut u8 { let mut v = Vec::<u8>::with_capacity(n); let p = v.as_mut_ptr(); std::mem::forget(v); p }
fn take(p: *mut u8, n: usize) -> Vec<u8> { unsafe { Vec::from_raw_parts(p, n, n) } }
#[no_mangle] pub extern "C" fn result_ptr() -> *const u8 { OUT.with(|o| o.borrow().as_ptr()) }
#[no_mangle] pub extern "C" fn result_len() -> usize { OUT.with(|o| o.borrow().len()) }
/// 1 = loaded (the result: the bundle's version), 0 = refused (the result: why)
#[no_mangle] pub extern "C" fn load(p: *mut u8, n: usize) -> u32 {
    BUNDLE.with(|b| *b.borrow_mut() = take(p, n));
    match gen::GenRs::load("bundle") { Ok(g) => { put(format!("{}{}", g.version, if g.has_summon() { "+summons" } else { "" })); GEN.with(|x| *x.borrow_mut() = Some(g)); 1 } Err(e) => { put(e); 0 } }
}
/// 1 = the reply, 0 = why there is none
#[no_mangle] pub extern "C" fn respond(p: *mut u8, n: usize) -> u32 {
    let req: serde_json::Value = match serde_json::from_slice(&take(p, n)) { Ok(v) => v, Err(e) => { put(e.to_string()); return 0; } };
    GEN.with(|g| match g.borrow().as_ref() {
        None => { put("no bundle loaded".into()); 0 }
        Some(g) => match g.respond(&req) { Ok(v) => { put(v.to_string()); 1 } Err(e) => { put(e); 0 } },
    })
}
