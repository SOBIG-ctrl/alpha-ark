//! Takes engine/src/{gen,lpfeat,jsv}.rs as they are and changes only what a module without files, clock and FMA instructions needs:
//! the bundle comes from memory, the timer is a stub, and the matrix kernel's inner loop is WebAssembly SIMD. Every change must match
//! the source exactly once (or the stated number of times), else the build stops: an edited engine file is looked at again.
use std::{env, fs, path::Path};

fn sub(s: String, from: &str, to: &str, n: usize) -> String {
    let c = s.matches(from).count();
    assert!(if n == 0 { c > 0 } else { c == n }, "gen.rs changed: {} matches of {:?}", c, from);
    s.replace(from, to)
}

fn main() {
    let src = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../engine/src");
    let out = env::var("OUT_DIR").unwrap();
    for f in ["gen.rs", "lpfeat.rs", "jsv.rs"] {
        let p = src.join(f);
        println!("cargo:rerun-if-changed={}", p.display());
        let mut s = fs::read_to_string(&p).unwrap();
        // include! cannot take inner doc comments
        s = s.lines().map(|l| if let Some(r) = l.strip_prefix("//!") { format!("//{}", r) } else { l.to_string() }).collect::<Vec<_>>().join("\n");
        if f == "gen.rs" && env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "wasm32" {
            s = sub(s, "let bytes = std::fs::read(path).map_err(|e| format!(\"ECON_GEN_RS {}: {}\", path, e))?;", "let bytes = crate::bundle();", 1);
            s = sub(s, "let t0 = std::time::Instant::now();", "let t0 = crate::NoClock;", 1);
            s = sub(s, "for kk in 0..k { let xv = xr[kk]; let wr = &wp[kk * 16..kk * 16 + 16]; for j in 0..16 { acc[j] = xv.mul_add(wr[j], acc[j]); } }", "crate::panel(xr, wp, &mut acc);", 1);
            s = sub(s, ".mul_add(", ".fma_(", 0);
            s = format!("use crate::Fma as _;\n{}", s);
        }
        fs::write(Path::new(&out).join(f), s).unwrap();
    }
}
