// Granite & Glass delivery program.
//
// This entrypoint packages the finished curling game — four ends of play,
// sweeping to coax a stone farther, and the hammer advantage for the side
// throwing last — into the output folder expected by the platform. It copies
// the game and its screenshots, checks that the bundle is complete and fully
// offline, and then writes the dossier describing what was delivered.
//
// To try it locally, point MAKEFUN_OUTPUT_DIR at a scratch folder, for
// example: MAKEFUN_OUTPUT_DIR=./local-output node main.ts
// Without that variable the program writes to /output instead.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

/**
 * @typedef {object} DossierCaps
 * @property {number} text_max_bytes
 * @property {{ max: number, max_bytes: number }} screenshots
 * @property {number} game_max_files
 * @property {number} game_max_bytes
 * @property {number} game_path_max_bytes
 */

/** @type {DossierCaps} */
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR
  ? resolve(process.env.MAKEFUN_OUTPUT_DIR)
  : "/output";

/** @param {string} message @returns {never} */
function fail(message) {
  console.error(`Granite & Glass packaging stopped: ${message}`);
  process.exit(1);
}

/** @param {string} relativePath @returns {string} */
function requireFile(relativePath) {
  const absolutePath = join(repoRoot, relativePath);
  if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
    fail(`required file is missing: ${relativePath}`);
  }
  return absolutePath;
}

const indexHtml = requireFile(join("game", "index.html"));
const mainScript = requireFile(join("game", "src", "main.js"));
const audioScript = requireFile(join("game", "src", "audio.js"));

const screenshotsDir = join(repoRoot, "screenshots");
if (!existsSync(screenshotsDir) || !statSync(screenshotsDir).isDirectory()) {
  fail("required screenshots folder is missing: screenshots");
}

const screenshotNames = readdirSync(screenshotsDir, { withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name)
  .filter((name) => [".jpg", ".jpeg", ".png"].includes(extname(name).toLowerCase()))
  .sort();

if (screenshotNames.length !== 3 && screenshotNames.length !== 4) {
  fail(
    `expected 3 or 4 screenshots (.jpg, .jpeg, or .png) in screenshots/, ` +
      `found ${screenshotNames.length}` +
      (screenshotNames.length > 0 ? `: ${screenshotNames.join(", ")}` : ""),
  );
}

for (const name of screenshotNames) {
  if (statSync(join(screenshotsDir, name)).size === 0) {
    fail(`screenshot file is empty and cannot be delivered: screenshots/${name}`);
  }
}

for (const [label, filePath] of [
  ["game/index.html", indexHtml],
  ["game/src/main.js", mainScript],
  ["game/src/audio.js", audioScript],
]) {
  const text = readFileSync(filePath, "utf8");
  if (text.includes("http://") || text.includes("https://")) {
    fail(`${label} references an external web address; the game must work offline`);
  }
}

mkdirSync(outputDir, { recursive: true });
cpSync(join(repoRoot, "game"), join(outputDir, "game"), { recursive: true });
cpSync(screenshotsDir, join(outputDir, "screenshots"), { recursive: true });

/** @type {string} */
let dossierText;
try {
  dossierText = buildDossier(outputDir, CAPS);
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Granite & Glass dossier could not be built: ${detail}`);
  process.exit(1);
}

writeFileSync(join(outputDir, "dossier.json"), dossierText, "utf8");

console.log(
  `Granite & Glass packaged: ${screenshotNames.length} screenshots copied, dossier.json written.`,
);
