//! SH_REMAKE_BATTLES=<checkout of the web remake>: the co-op matches' battles — every seat's field, the 联防 field, the leader
//! fights — are stepped by that checkout's own code (tools/remake_battles.mjs, one Node process per thread) instead of
//! crate::sim, and the match keeps the remake's rules where this engine follows the real game (crate::livefix, the pool's extra
//! 1 %). For training on a version of the remake this engine has no port of. Run it with SH_DATA_DIR=<the version's data>,
//! SH_ENEMY_BUFFS= (the version's own per-round table) and SH_REMAKE_VERSION=<the version id> (default act3autochess@V3_1_2).
use serde_json::{json, Value};
use std::cell::RefCell;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

fn repo() -> Option<&'static str> {
    static R: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    R.get_or_init(|| std::env::var("SH_REMAKE_BATTLES").ok().filter(|s| !s.is_empty())).as_deref()
}
pub fn on() -> bool { repo().is_some() }

struct Worker { child: Child, to: ChildStdin, from: BufReader<ChildStdout> }
impl Drop for Worker { fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); } }
impl Worker {
    fn start() -> Worker {
        let script = std::env::var("SH_REMAKE_WORKER").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| concat!(env!("CARGO_MANIFEST_DIR"), "/tools/remake_battles.mjs").to_string());
        let version = std::env::var("SH_REMAKE_VERSION").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "act3autochess@V3_1_2".to_string());
        let mut child = Command::new("node").args(["--max-old-space-size=1536", "--max-semi-space-size=64", "--single-threaded-gc", &script, "--version", &version]).env("SP_REPO", repo().unwrap())
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap_or_else(|e| panic!("SH_REMAKE_BATTLES: node {}: {}", script, e));
        let (to, from) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
        Worker { child, to, from }
    }
    fn ask(&mut self, q: &Value) -> Result<Value, String> {
        let mut line = serde_json::to_string(q).map_err(|e| e.to_string())?;
        line.push('\n');
        self.to.write_all(line.as_bytes()).and_then(|_| self.to.flush()).map_err(|e| e.to_string())?;
        let mut a = String::new();
        if self.from.read_line(&mut a).map_err(|e| e.to_string())? == 0 { return Err("the Node process ended".into()); }
        serde_json::from_str(&a).map_err(|e| e.to_string())
    }
}
thread_local! { static W: RefCell<Option<Worker>> = const { RefCell::new(None) }; }

/// one answer of this thread's worker; a process that died is started again once (a battle is a function of its request)
fn ask(q: Value) -> Value {
    W.with(|w| {
        let mut w = w.borrow_mut();
        let mut last = String::new();
        for _ in 0..2 {
            match w.get_or_insert_with(Worker::start).ask(&q) {
                Ok(a) => {
                    if let Some(f) = a.get("fail") { panic!("remake battle {}: {}", q["fieldId"], f); }
                    if let Some(e) = a.get("errors").and_then(|e| e.as_array()).filter(|e| !e.is_empty()) { eprintln!("remake battle error (round {}): {}", q["spec"]["round"], Value::Array(e.clone())); }
                    return a;
                }
                Err(e) => { last = e; *w = None; }
            }
        }
        panic!("remake battle worker: {}", last)
    })
}

/// a normal or 联防 field played to its end: (its result, ticks)
pub fn field(spec: &Value, seed: u32, field_id: &str) -> (Value, usize) {
    let mut a = ask(json!({ "op": "field", "spec": spec, "seed": seed, "fieldId": field_id }));
    (a["res"].take(), a["ticks"].as_u64().unwrap_or(0) as usize)
}

pub struct Boss { pub res: Vec<Value>, pub ticks: usize, pub dt: f64, pub kill: Option<usize>, pub pool: f64, pub lp: f64 }
/// a leader round: all its fields on one pool and the team LP. `clock` = (overtimeAfterReal, timeScale, overtimeDrainReal)
pub fn boss(fields: &[(String, u32, Value)], pool: f64, lp: f64, clock: (f64, f64, f64)) -> Boss {
    let fs: Vec<Value> = fields.iter().map(|(id, seed, spec)| json!({ "spec": spec, "seed": seed, "fieldId": id })).collect();
    let mut a = ask(json!({ "op": "boss", "fields": fs, "pool": pool, "lp": lp, "start": clock.0, "scale": clock.1, "drain": clock.2 }));
    Boss { ticks: a["ticks"].as_u64().unwrap() as usize, dt: a["dt"].as_f64().unwrap(), kill: a["kill"].as_u64().map(|x| x as usize), pool: a["pool"].as_f64().unwrap(), lp: a["lp"].as_f64().unwrap(),
        res: a["res"].as_array_mut().map(std::mem::take).unwrap_or_default() }
}
