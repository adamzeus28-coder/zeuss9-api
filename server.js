const express = require("express");

if (typeof fetch !== "function") {
  console.error("[LOI] Can Node.js >= 18 de su dung fetch.");
  process.exit(1);
}

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(200);
  next();
});
app.use(express.json());
app.set("json spaces", 2);

const PORT = process.env.PORT || 3000;
const HOST = "0.0.0.0";

const ADMIN_TAG = process.env.ADMIN_TAG || "@cskhzeuss9";
const ALGO_VERSION = "v8.4_zeuss_anti_whipsaw";

const API_URL =
  process.env.API_URL ||
  "https://wtxmd52.tele68.com/v1/txmd5/sessions?cp=R&cl=R&pf=web&at=4d3971b6956a5309f02b8bf55c093399";

const DATA_DIR = process.env.DATA_DIR || __dirname;
const CACHE_FILE = path.join(DATA_DIR, "zeuss_sessions.json");
const MAX_SESSIONS = 2000;

const toLabel = (r) => (r === "TAI" ? "Tài" : "Xỉu");
const opp = (r) => (r === "TAI" ? "XIU" : "TAI");

process.on("uncaughtException", (err) => console.error("[Uncaught]", err.message));
process.on("unhandledRejection", (err) =>
  console.error("[Unhandled]", err?.message || err)
);

function extractDice(s) {
  if (!s || typeof s !== "object") return null;
  const arr = s.dices || s.dice || s.xucxac || null;
  if (Array.isArray(arr) && arr.length === 3) {
    const nums = arr.map(Number);
    if (nums.every((n) => Number.isFinite(n) && n >= 1 && n <= 6)) return nums;
  }
  if (s.d1 != null && s.d2 != null && s.d3 != null) {
    const nums = [Number(s.d1), Number(s.d2), Number(s.d3)];
    if (nums.every((n) => Number.isFinite(n) && n >= 1 && n <= 6)) return nums;
  }
  return null;
}

function normalizeResult(s, dice) {
  if (!s || typeof s !== "object") return "XIU";
  const raw = String(
    s.resultTruyenThong || s.result || s.ketQua || s.kq || ""
  ).toUpperCase();
  if (raw === "TAI" || raw === "TÀI" || raw === "T") return "TAI";
  if (raw === "XIU" || raw === "XỈU" || raw === "X") return "XIU";
  if (Array.isArray(dice) && dice.length === 3) {
    return dice.reduce((a, b) => a + b, 0) >= 11 ? "TAI" : "XIU";
  }
  const pt = Number(s.point || s.tong || 0);
  if (pt > 0) return pt >= 11 ? "TAI" : "XIU";
  return "XIU";
}

function normalizeSession(s) {
  if (!s || typeof s !== "object") return null;
  const id = Number(s.id ?? s.phien ?? s.sessionId ?? s.round);
  if (!Number.isFinite(id) || id <= 0) return null;
  const dice = extractDice(s);
  const res = normalizeResult(s, dice);
  const md5 = String(s.md5 || s.hash || s.md5Hash || s.ban_md5 || "").trim();
  return {
    id,
    dices: dice,
    resultTruyenThong: res,
    md5,
  };
}

let archive = [];

function loadCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
      if (Array.isArray(raw)) {
        archive = raw.map(normalizeSession).filter(Boolean);
      }
    }
  } catch (e) {
    archive = [];
  }
}

function saveCache() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(archive.slice(-MAX_SESSIONS)));
  } catch (e) {}
}

function mergeList(list) {
  const map = new Map();
  for (const item of archive) {
    const n = normalizeSession(item);
    if (n) map.set(n.id, n);
  }
  if (Array.isArray(list)) {
    for (const item of list) {
      const n = normalizeSession(item);
      if (n) map.set(n.id, n);
    }
  }
  archive = Array.from(map.values()).sort((a, b) => a.id - b.id);
  if (archive.length > MAX_SESSIONS) {
    archive = archive.slice(-MAX_SESSIONS);
  }
  saveCache();
  return archive;
}

async function fetchSessions() {
  let lastErr = null;
  for (let i = 0; i < 5; i++) {
    try {
      const resp = await fetch(API_URL, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Accept: "application/json",
        },
        signal: AbortSignal ? AbortSignal.timeout(8000) : undefined,
      });
      const json = await resp.json();
      const rawList = Array.isArray(json?.list)
        ? json.list
        : Array.isArray(json?.data?.list)
          ? json.data.list
          : Array.isArray(json?.sessions)
            ? json.sessions
            : null;

      if (rawList && rawList.length > 0) {
        const cleaned = rawList.map(normalizeSession).filter(Boolean);
        cleaned.sort((a, b) => a.id - b.id);
        return mergeList(cleaned);
      }
      lastErr = new Error("Thieu danh sach phien tu nguon");
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  if (archive.length > 0) return archive;
  throw lastErr || new Error("Loi lay du lieu lich su");
}

function runsOf(list) {
  const valid = Array.isArray(list)
    ? list.filter((x) => x && (x.resultTruyenThong === "TAI" || x.resultTruyenThong === "XIU"))
    : [];
  if (!valid.length) return [];

  const runs = [];
  let side = valid[0].resultTruyenThong;
  let len = 1;
  for (let i = 1; i < valid.length; i++) {
    if (valid[i].resultTruyenThong === side) len++;
    else {
      runs.push({ side, len });
      side = valid[i].resultTruyenThong;
      len = 1;
    }
  }
  runs.push({ side, len });
  return runs;
}

// Kiem tra nhip dao chieu lien tuc (whipsaw) de tranh bi gay 3-4 tay lien tiep
function countRecentAlternations(sides, maxLookback = 6) {
  const arr = sides.slice(-maxLookback);
  let alt = 0;
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] !== arr[i - 1]) alt++;
  }
  return alt;
}

function md5MicroSignal(md5Str) {
  if (!md5Str || typeof md5Str !== "string") return null;
  const clean = md5Str.trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(clean)) return null;

  const digest = crypto.createHash("sha256").update(clean).digest();
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += digest[i];

  return {
    side: sum % 2 === 0 ? "TAI" : "XIU",
    weight: 0.25 + (sum % 20) / 100, // 0.25 - 0.44
  };
}

function predictAntiWhipsaw(history) {
  const valid = Array.isArray(history)
    ? history.filter((x) => x && (x.resultTruyenThong === "TAI" || x.resultTruyenThong === "XIU"))
    : [];

  if (!valid.length) {
    return {
      Du_Doan: "Tài",
      Do_tin_cay: "52%",
      cau_hien_tai: "Dang nap lich su",
    };
  }

  const n = valid.length;
  const last = valid[n - 1];
  const cur = last.resultTruyenThong;
  const rev = opp(cur);

  let scoreTai = 0;
  let scoreXiu = 0;
  const tags = [];

  const add = (side, pts) => {
    if (side === "TAI") scoreTai += pts;
    else scoreXiu += pts;
  };

  const runs = runsOf(valid);
  const streakLen = (runs[runs.length - 1] || { len: 1 }).len;

  const sides = valid.map((x) => x.resultTruyenThong);
  const last8 = sides.slice(-8);
  const last10 = sides.slice(-10);
  const last20 = sides.slice(-20);

  let flips10 = 0;
  for (let i = 1; i < last10.length; i++) {
    if (last10[i] !== last10[i - 1]) flips10++;
  }

  const alt8 = countRecentAlternations(last8, 8);
  const isWhipsawZone = alt8 >= 6 && streakLen <= 2;

  const tai10 = last10.filter((x) => x === "TAI").length;
  const xiu10 = last10.length - tai10;
  const tai20 = last20.filter((x) => x === "TAI").length;
  const xiu20 = last20.length - tai20;
  const diff10 = Math.abs(tai10 - xiu10);

  // 1. Khi 10 phien can bang (5T/5X hoac lech <= 2) va dao lien tuc:
  // Khong duoi theo cau bam 1 chieu nua ma uu tien hoi quy / dao nguoc nhip
  if (isWhipsawZone && diff10 <= 2) {
    const antiSide = tai10 > xiu10 ? "XIU" : tai10 < xiu10 ? "TAI" : rev;
    add(antiSide, 1.35);
    tags.push(`Chong gay ${alt8}/7 dao->${toLabel(antiSide)}`);
  } else if (flips10 >= 6 && diff10 >= 2) {
    // Chi theo bam khi co do lech ro ret de tranh gay lien tiep
    add(cur, 1.05 + (flips10 - 6) * 0.12);
    tags.push(`Bam ${flips10}/10->${toLabel(cur)}`);
  }

  // 2. Be bet dai >= 3 (som hon de khong om bet qua lau)
  if (streakLen >= 3) {
    add(rev, 1.15 + Math.min(0.7, (streakLen - 3) * 0.18));
    tags.push(`Be ${toLabel(cur)} x${streakLen}->${toLabel(rev)}`);
  }

  // 3. Hoi quy can bang 10 & 20 phien
  const mr10Side = tai10 >= xiu10 ? "XIU" : "TAI";
  add(mr10Side, 0.55 + diff10 * 0.1);

  const mr20Side = tai20 >= xiu20 ? "XIU" : "TAI";
  add(mr20Side, 0.35 + Math.abs(tai20 - xiu20) * 0.04);

  tags.push(`10P:${tai10}T/${xiu10}X`);

  // 4. Doi sanh mau 3 doan trong lich su
  if (n >= 40 && runs.length >= 4) {
    const map = new Map();
    for (let i = 20; i < n; i++) {
      const subRuns = runsOf(valid.slice(0, i));
      if (subRuns.length < 3) continue;
      const key = subRuns.slice(-3).map((r) => r.len).join("-");
      const stat = map.get(key) || { tiep: 0, be: 0 };
      if (valid[i].resultTruyenThong === valid[i - 1].resultTruyenThong) stat.tiep++;
      else stat.be++;
      map.set(key, stat);
    }

    const curKey = runs.slice(-3).map((r) => r.len).join("-");
    const stat = map.get(curKey);
    if (stat && stat.tiep + stat.be >= 10) {
      const total = stat.tiep + stat.be;
      const pTiep = stat.tiep / total;
      if (pTiep >= 0.65 && !isWhipsawZone) {
        add(cur, 0.8 + (pTiep - 0.5) * 1.2);
        tags.push(`Mau ${curKey}->${toLabel(cur)}`);
      } else if (pTiep <= 0.4) {
        add(rev, 0.85 + (0.5 - pTiep) * 1.3);
        tags.push(`Mau ${curKey}->${toLabel(rev)}`);
      }
    }
  }

  // 5. Tin hieu phu nhe tu MD5
  const sig = md5MicroSignal(last.md5);
  if (sig) {
    add(sig.side, sig.weight);
  }

  const pick = scoreTai >= scoreXiu ? "TAI" : "XIU";
  const diff = Math.abs(scoreTai - scoreXiu);
  const total = Math.max(0.1, scoreTai + scoreXiu);
  const rawConf = Math.round(54 + (diff / total) * 34);
  const maxCap = isWhipsawZone ? 64 : 74;
  const confidence = Math.min(maxCap, Math.max(52, rawConf));

  return {
    Du_Doan: toLabel(pick),
    Do_tin_cay: `${confidence}%`,
    cau_hien_tai: tags.slice(0, 3).join(" | "),
  };
}

let latestPayload = {
  admin: ADMIN_TAG,
  ban_md5: "",
  "Phien#": 0,
  Du_Doan: "",
  Do_tin_cay: "",
  cau_hien_tai: "",
};

let running = false;

async function updatePrediction() {
  if (running) return;
  running = true;
  try {
    const sessions = await fetchSessions();
    const cleaned = sessions.map(normalizeSession).filter(Boolean);
    if (!cleaned.length) return;

    const last = cleaned[cleaned.length - 1];
    const nextPhien = last.id + 1;
    const pred = predictAntiWhipsaw(cleaned);

    latestPayload = {
      admin: ADMIN_TAG,
      ban_md5: last.md5 || "",
      "Phien#": nextPhien,
      Du_Doan: pred.Du_Doan,
      Do_tin_cay: pred.Do_tin_cay,
      cau_hien_tai: pred.cau_hien_tai,
    };
  } catch (e) {
    console.error("[Update Error]", e.message);
  } finally {
    running = false;
  }
}

app.get("/", (req, res) => {
  res.json(latestPayload);
});

app.get("/api/predict", (req, res) => {
  res.json(latestPayload);
});

loadCache();
app.listen(PORT, HOST, () => {
  console.log(`[${ALGO_VERSION}] Running on http://${HOST}:${PORT}`);
  updatePrediction();
  setInterval(updatePrediction, 5000);
});
