#!/usr/bin/env node
// Generates the bundled timer sound pack with the shared Voice API.
// Development-time only — the shipping app never talks to the network for sounds.
//
//   VOICE_API_TOKEN=... node Scripts/generate-sounds.mjs
//
// Output lands in GameToolkit/Resources/Sounds/*.caf (CAF/IMA4 mono, via afconvert).
// CAF/IMA4 is mandatory, not cosmetic: UNNotificationSound silently falls back to the
// default tone for AAC files, while CAF plays everywhere the timer needs it —
// AVAudioPlayer, local notifications, and AlarmKit. Idempotent: existing .caf files are
// skipped, so re-runs don't burn API credits; delete a file to regenerate it.
//
// Node 20+, no dependencies (matches server/ convention). Requires macOS (afconvert).

import { mkdirSync, existsSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const voiceToken = process.env.VOICE_API_TOKEN;
if (!voiceToken) {
  console.error("Set VOICE_API_TOKEN to generate sounds. Nothing was changed.");
  process.exit(1);
}
const voiceOrigin = new URL("https://voice.nathanfennel.com");

async function renderSound(sound) {
  const headers = { authorization: `Bearer ${voiceToken}`, accept: "audio/mpeg, application/json" };
  const timeout = AbortSignal.timeout(120_000);
  let response = await fetch(new URL("/v1/sfx", voiceOrigin), {
    method: "POST",
    redirect: "error",
    signal: timeout,
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ text: sound.prompt, durationSeconds: sound.duration, promptInfluence: 0.4, loop: false }),
  });
  while (response.status === 202) {
    const { statusUrl } = await response.json();
    const pollUrl = typeof statusUrl === "string" && new URL(statusUrl, voiceOrigin);
    if (!pollUrl || pollUrl.origin !== voiceOrigin.origin || pollUrl.username || pollUrl.password || pollUrl.search || pollUrl.hash ||
        !/^\/v1\/jobs\/sfx\/[\w-]+$/.test(pollUrl.pathname)) {
      throw new Error("Invalid Voice API status URL");
    }
    await delay(2_000, undefined, { signal: timeout });
    response = await fetch(pollUrl, { headers, redirect: "error", signal: timeout });
  }
  if (response.status !== 200 || !response.headers.get("content-type")?.startsWith("audio/mpeg")) {
    throw new Error(`Voice API returned HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error("Voice API returned empty audio");
  return bytes;
}

// One distinct character per sound; ids must match TimerSound's raw values.
const SOUNDS = [
  { id: "chime",   duration: 2.5, prompt: "A single warm two-note wind chime, clean decay, no background noise" },
  { id: "gong",    duration: 3.0, prompt: "A soft mallet strike on a small brass gong, gentle sustained ring, no background noise" },
  { id: "buzzer",  duration: 2.0, prompt: "A short friendly game-show buzzer, rounded tone, not harsh, no background noise" },
  { id: "bell",    duration: 2.0, prompt: "A bright hotel desk bell ding, single strike with natural ring-out, no background noise" },
  { id: "chirp",   duration: 2.0, prompt: "Two quick cheerful electronic chirps, like a songbird made of sine waves, no background noise" },
  { id: "drum",    duration: 2.0, prompt: "A quick tight double hit on a wooden hand drum, dry room, no background noise" },
  { id: "whistle", duration: 2.0, prompt: "A short ascending referee slide whistle, playful, no background noise" },
  { id: "klaxon",  duration: 2.5, prompt: "A brief melodic two-tone alert horn, pleasant and rounded, retro arcade feel, no background noise" },
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "GameToolkit", "Resources", "Sounds");
const tmpDir = path.join(root, ".tmp-sounds");
mkdirSync(outDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });

let generated = 0;
for (const sound of SOUNDS) {
  const cafPath = path.join(outDir, `${sound.id}.caf`);
  if (existsSync(cafPath)) {
    console.log(`✓ ${sound.id}.caf exists — skipping`);
    continue;
  }

  console.log(`… generating ${sound.id}`);
  let audio;
  try {
    audio = await renderSound(sound);
  } catch (error) {
    console.error(`✗ ${sound.id}: ${error.message}`);
    process.exitCode = 1;
    continue;
  }

  const mp3Path = path.join(tmpDir, `${sound.id}.mp3`);
  writeFileSync(mp3Path, audio);

  // CAF container, IMA4 @ 44.1 kHz, mono — ~30 KB per sound.
  execFileSync("afconvert", ["-f", "caff", "-d", "ima4@44100", "-c", "1", mp3Path, cafPath]);
  console.log(`✓ ${sound.id}.caf`);
  generated += 1;
}

rmSync(tmpDir, { recursive: true, force: true });
console.log(generated > 0
  ? `Done: ${generated} new sound(s). They're bundled automatically on the next build.`
  : "Done: nothing to generate.");
