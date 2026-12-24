#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const ROOT = path.resolve(import.meta.dirname, "..");
const WRANGLER_CONFIG_PATH = path.join(ROOT, "wrangler.jsonc");
const MIGRATIONS = [
  "d1/0001_initial_schema.sql",
  "d1/0002_ads_and_autoreply.sql",
  "d1/0003_add_x_twitter.sql",
  "d1/0004_follow_gate_dm.sql",
];

function runWrangler(args, opts = {}) {
  return execFileSync("npx", ["wrangler", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: opts.stdio ?? ["ignore", "pipe", "pipe"],
  });
}

function runWranglerWithInput(args, stdinText) {
  const res = spawnSync("npx", ["wrangler", ...args], {
    cwd: ROOT,
    input: stdinText,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (res.status !== 0) {
    throw new Error(res.stderr || res.stdout || `wrangler ${args.join(" ")} failed`);
  }
  return res.stdout;
}

function hashPasswordPbkdf2(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100_000, 32, "sha256");
  return `pbkdf2$${salt.toString("hex")}$${derived.toString("hex")}`;
}

function stripJsonComments(text) {
  return text.replace(/^\s*\/\/.*$/gm, "");
}

function ensureLoggedIn() {
  try {
    const out = runWrangler(["whoami"]);
    if (!out.includes("You are logged in") && !out.includes("Account ID")) {
      throw new Error("Not logged in");
    }
    console.log("✔ Cloudflare Wrangler session detected.");
  } catch {
    console.log("\n→ Opening Cloudflare login in your browser...");
    const login = spawnSync("npx", ["wrangler", "login"], {
      cwd: ROOT,
      stdio: "inherit",
    });
    if (login.status !== 0) {
      throw new Error("Cloudflare login did not complete. Please run `npx wrangler login` and retry.");
    }
  }
}

function createOrFindD1(dbName) {
  try {
    const out = runWrangler(["d1", "create", dbName]);
    const match = out.match(/"database_id"\s*:\s*"([0-9a-f-]{36})"/i) || out.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (match) return match[1];
  } catch (err) {
    const msg = String(err?.stderr || err?.message || "");
    if (!msg.toLowerCase().includes("already exists")) {
      throw err;
    }
  }
  const listRaw = runWrangler(["d1", "list", "--json"]);
  const dbs = JSON.parse(listRaw);
  const found = dbs.find((d) => d.name === dbName);
  if (!found?.uuid) {
    throw new Error(`Could not find database_id for D1 database "${dbName}".`);
  }
  return found.uuid;
}

function createOrReuseR2(bucketName) {
  try {
    runWrangler(["r2", "bucket", "create", bucketName]);
    console.log(`✔ Created R2 bucket "${bucketName}".`);
  } catch (err) {
    const msg = String(err?.stderr || err?.message || "");
    if (msg.toLowerCase().includes("already exists") || msg.includes("10004")) {
      console.log(`✔ Reusing existing R2 bucket "${bucketName}".`);
    } else {
      throw err;
    }
  }

  try {
    const enableOut = runWrangler(["r2", "bucket", "dev-url", "enable", bucketName, "-y"]);
    const urlMatch = enableOut.match(/https:\/\/pub-[a-z0-9]+\.r2\.dev/i);
    if (urlMatch) return urlMatch[0];
  } catch {
    // Fallback to checking existing dev-url
  }

  try {
    const getOut = runWrangler(["r2", "bucket", "dev-url", "get", bucketName]);
    const urlMatch = getOut.match(/https:\/\/pub-[a-z0-9]+\.r2\.dev/i);
    if (urlMatch) return urlMatch[0];
  } catch {
    // User can enable r2.dev URL manually in Cloudflare Dashboard if needed
  }
  return null;
}

async function main() {
  console.log("\n=== Stibe Social Studio — Guided 1-Command Setup ===\n");
  ensureLoggedIn();

  const existingCfg = JSON.parse(stripJsonComments(fs.readFileSync(WRANGLER_CONFIG_PATH, "utf8")));
  const rl = readline.createInterface({ input, output });

  try {
    const workerName =
      (await rl.question(`1) Cloudflare Worker name [${existingCfg.name || "stibe-social-studio"}]: `)).trim() ||
      existingCfg.name ||
      "stibe-social-studio";
    const dbName =
      (await rl.question(`2) D1 database name [${existingCfg.d1_databases?.[0]?.database_name || "stibe-social-db"}]: `)).trim() ||
      existingCfg.d1_databases?.[0]?.database_name ||
      "stibe-social-db";
    const bucketName =
      (await rl.question(`3) R2 media bucket name [stibe-social-media]: `)).trim() ||
      "stibe-social-media";

    let adminPass = "";
    while (adminPass.length < 4) {
      const entered = (
        await rl.question("4) Choose a Studio login password (min 4 chars, leave blank to auto-generate): ")
      ).trim();
      if (!entered) {
        adminPass = `Stibe-${crypto.randomBytes(4).toString("hex")}`;
        console.log(`   Generated Studio password: ${adminPass}`);
      } else if (entered.length < 4) {
        console.log("   Please enter at least 4 characters.");
      } else {
        adminPass = entered;
      }
    }

    console.log("\n→ Provisioning Cloudflare D1 database and R2 bucket...");
    const databaseId = createOrFindD1(dbName);
    console.log(`✔ D1 database "${dbName}" ready (${databaseId}).`);

    const r2PublicUrl = createOrReuseR2(bucketName);
    if (r2PublicUrl) {
      console.log(`✔ R2 public media URL enabled: ${r2PublicUrl}`);
    } else {
      console.log("⚠ Could not auto-read r2.dev URL. Enable Public Development URL under R2 → Bucket → Settings later.");
    }

    existingCfg.name = workerName;
    existingCfg.d1_databases = [
      {
        binding: "DB",
        database_name: dbName,
        database_id: databaseId,
      },
    ];
    existingCfg.r2_buckets = [
      {
        binding: "MEDIA",
        bucket_name: bucketName,
      },
    ];
    existingCfg.vars = {
      ...(existingCfg.vars || {}),
      R2_PUBLIC_BASE_URL: r2PublicUrl || existingCfg.vars?.R2_PUBLIC_BASE_URL || "https://YOUR_R2_PUBLIC_SUBDOMAIN.r2.dev",
    };
    fs.writeFileSync(WRANGLER_CONFIG_PATH, JSON.stringify(existingCfg, null, 2) + "\n", "utf8");
    console.log("✔ Updated wrangler.jsonc.");

    console.log("\n→ Applying D1 database migrations...");
    for (const file of MIGRATIONS) {
      runWrangler(["d1", "execute", dbName, "--remote", "--yes", `--file=${file}`]);
      console.log(`  ✔ ${file}`);
    }

    console.log("\n→ Generating and uploading encrypted Worker secrets...");
    const mcpKey = crypto.randomBytes(32).toString("hex");
    const secrets = {
      ADMIN_PASSWORD_HASH: hashPasswordPbkdf2(adminPass),
      SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      MCP_API_KEY: mcpKey,
      ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
    };
    for (const [key, value] of Object.entries(secrets)) {
      runWranglerWithInput(["secret", "put", key], value);
      console.log(`  ✔ Secret ${key} set`);
    }

    console.log("\n→ Building and deploying Stibe Social Studio...");
    execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
    const deployOut = runWrangler(["deploy"]);
    const deployedUrlMatch = deployOut.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i);
    let finalUrl = deployedUrlMatch ? deployedUrlMatch[0] : existingCfg.vars?.APP_ORIGIN;

    if (deployedUrlMatch && existingCfg.vars?.APP_ORIGIN !== deployedUrlMatch[0]) {
      existingCfg.vars.APP_ORIGIN = deployedUrlMatch[0];
      fs.writeFileSync(WRANGLER_CONFIG_PATH, JSON.stringify(existingCfg, null, 2) + "\n", "utf8");
      runWrangler(["deploy"]);
      finalUrl = deployedUrlMatch[0];
    }

    console.log("\n✅ Stibe Social Studio is LIVE!\n");
    console.log(`   Dashboard URL : ${finalUrl}`);
    console.log(`   Login Password: ${adminPass}`);
    console.log(`   Remote MCP URL: ${finalUrl}/mcp`);
    console.log(`   MCP API Key   : ${mcpKey}`);
    if (!r2PublicUrl) {
      console.log("\n   Next: In Cloudflare Dashboard → R2 → " + bucketName + " → Settings,");
      console.log("   enable Public Development URL (r2.dev), set R2_PUBLIC_BASE_URL in wrangler.jsonc, and run `npm run deploy`.");
    }
    console.log("\n   Open your Dashboard → 'MCP & Hooks' to paste your Zapier Catch Hook URLs.\n");
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error("\n✖ Setup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
