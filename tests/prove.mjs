// Radar on the small world, and every feature in prowl.features.cjs proved on it: node tests/prove.mjs [name] (npm run prove -- photo)
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
const root = join(import.meta.dirname, ".."), port = 18201 + Math.floor(Math.random() * 90), base = `http://127.0.0.1:${port}`;
const prowl = join(process.env.PROWL_DIR ?? "", "bin/prowl.js");
if (!process.env.PROWL_DIR || !existsSync(prowl)) { console.error("The films need prowl, a browser runner that is not public yet: PROWL_DIR says where it is. `npm test` needs none of it."); process.exit(1); }
const python = [process.env.RADAR_PYTHON, join(root, ".venv/bin/python"), "/opt/radar/venv/bin/python"].find((p) => p && existsSync(p)) ?? "python3";
const server = spawn(python, ["tests/serve.py", String(port)], { cwd: root, stdio: "inherit" });
const end = (code) => { server.removeAllListeners("exit"); server.kill(); process.exit(code); };
server.on("exit", () => { console.error("the app did not start"); process.exit(1); });
for (let i = 0; ; i++) { try { if ((await fetch(`${base}/radar/_health`)).ok) break; } catch { /* not up yet */ } if (i > 60) end(1); await new Promise((r) => setTimeout(r, 500)); }

spawn(process.execPath, [prowl, "prove", base, "--config=prowl.config.cjs", ...process.argv.slice(2)], { cwd: root, stdio: "inherit" }).on("exit", (code) => end(code ?? 1));
