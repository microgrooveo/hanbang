import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const html = readFileSync(new URL("./front/app.html", import.meta.url), "utf8");
const server = readFileSync(new URL("./front/server.js", import.meta.url), "utf8").replace('import { APP_HTML } from "./app.js";', `const APP_HTML = ${JSON.stringify(html)};`);
mkdirSync(new URL("./dist/", import.meta.url), { recursive: true });
writeFileSync(new URL("./dist/_worker.js", import.meta.url), server);
console.log("built", server.length);
