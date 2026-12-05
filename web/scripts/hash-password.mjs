#!/usr/bin/env node
/**
 * Fork addition: hashes a password for APP_ADMIN_PASSWORD_HASH / APP_USER_PASSWORD_HASH
 * (src/lib/fr/auth.ts). The password is typed without being shown and never written to disk.
 *
 *   node scripts/hash-password.mjs
 */
import { pbkdf2Sync, randomBytes } from "node:crypto";
import readline from "node:readline";

const ITERATIONS = 210000;

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => {
      if (text.startsWith(question)) process.stdout.write(question);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const password = await ask("Mot de passe : ");
const again = await ask("Encore une fois : ");
if (!password || password !== again) {
  console.error("Les deux saisies sont vides ou différentes : rien n'est généré.");
  process.exit(1);
}
if (password.length < 10) console.warn("Attention : moins de 10 caractères, c'est court pour un site sur internet.");
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, ITERATIONS, 32, "sha256");
console.log(`\npbkdf2_sha256$${ITERATIONS}$${salt.toString("base64")}$${hash.toString("base64")}`);
