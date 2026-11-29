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
const ALGO_VERSION = "v8.3_zeuss_ensemble";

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
  const valid = list.filter((x) => x && x.resultTruyenThong);
  if (valid.length === 0) return [];
  const rs = [];
  let side = valid[0].resultTruyenThong;
  let len = 1;
  for (let i = 1; i < valid.length; i++) {
    if (valid[i].resultTruyenThong === side) len++;
    else {
      rs.push({ side, len });
      side = valid[i].resultTruyenThong;
      len = 1;
    }
  }
  rs.push({ side, len });
  return rs;
}

function md5MicroSignal(md5Str) {
  if (!md5Str || !/^[a-fA-F0-9]{32}$/.test(md5Str)) return null;
  const buf = crypto.createHash("sha256").update(md5Str.toLowerCase()).digest();
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += buf[i];
  const side = sum % 2 === 0 ? "TAI" : "XIU";
  const weight = 0.35 + (sum % 25) / 100; // 0.35 - 0.59 (tin hieu phu)
  return { side, weight };
}

function predictComposite(history) {
  const valid = history.filter((x) => x && x.resultTruyenThong);
  const n = valid.length;
  if (n === 0) {
    return {
      Du_Doan: "Tài",
      Do_tin_cay: "50%",
      cau_hien_tai: "Dang nap lich su",
    };
  }

  const cur = valid[n - 1];
  const curSide = cur.resultTruyenThong;
  const oppSide = opp(curSide);

  let scoreTai = 0;
  let scoreXiu = 0;
  const tags = [];

  const rs = runsOf(valid);
  const curRun = rs[rs.length - 1] || { side: curSide, len: 1 };
  const streakLen = curRun.len;

  const last10 = valid.slice(-10).map((x) => x.resultTruyenThong);
  const last20 = valid.slice(-20).map((x) => x.resultTruyenThong);

  let flips10 = 0;
  for (let i = 1; i < last10.length; i++) {
    if (last10[i] !== last10[i - 1]) flips10++;
  }

  const tai10 = last10.filter((x) => x === "TAI").length;
  const xiu10 = last10.length - tai10;
  const tai20 = last20.filter((x) => x === "TAI").length;
  const xiu20 = last20.length - tai20;

  // 1. Cau bam (trong so 1.4)
  if (flips10 >= 6) {
    const w = 1.1 + (flips10 - 6) * 0.15;
    if (curSide === "TAI") scoreTai += w;
    else scoreXiu += w;
    tags.push(`Bam ${flips10}/10->${toLabel(curSide)}`);
  }

  // 2. Be bet dai >= 4 (trong so 1.3)
  if (streakLen >= 4) {
    const w = 1.15 + Math.min(0.6, (streakLen - 4) * 0.15);
    if (oppSide === "TAI") scoreTai += w;
    else scoreXiu += w;
    tags.push(`Be bet ${toLabel(curSide)} x${streakLen}`);
  }

  // 3. Hoi quy can bang 10 & 20 phien (trong so 1.0)
  const mrSide10 = tai10 >= xiu10 ? "XIU" : "TAI";
  const mrWeight10 = 0.6 + Math.abs(tai10 - xiu10) * 0.08;
  if (mrSide10 === "TAI") scoreTai += mrWeight10;
  else scoreXiu += mrWeight10;

  const mrSide20 = tai20 >= xiu20 ? "XIU" : "TAI";
  const mrWeight20 = 0.35 + Math.abs(tai20 - xiu20) * 0.04;
  if (mrSide20 === "TAI") scoreTai += mrWeight20;
  else scoreXiu += mrWeight20;

  tags.push(`10P:${tai10}T/${xiu10}X`);

  // 4. Doi sanh mau 3 run trong lich su (trong so 1.35)
  if (n >= 40 && rs.length >= 4) {
    const sigMap = {};
    for (let i = 20; i < n; i++) {
      const sub = valid.slice(0, i);
      const subRuns = runsOf(sub);
      if (subRuns.length < 3) continue;
      const key = subRuns.slice(-3).map((r) => r.len).join("-");
      sigMap[key] = sigMap[key] || { tiep: 0, be: 0 };
      if (valid[i].resultTruyenThong === valid[i - 1].resultTruyenThong) {
        sigMap[key].tiep++;
      } else {
        sigMap[key].be++;
      }
    }
    const curSig = rs.slice(-3).map((r) => r.len).join("-");
    const stat = sigMap[curSig];
    if (stat && stat.tiep + stat.be >= 10) {
      const total = stat.tiep + stat.be;
      const pTiep = stat.tiep / total;
      if (pTiep >= 0.6) {
        const w = 0.9 + (pTiep - 0.5) * 1.4;
        if (curSide === "TAI") scoreTai += w;
        else scoreXiu += w;
        tags.push(`Mau ${curSig}->${toLabel(curSide)}`);
      } else if (pTiep <= 0.4) {
        const w = 0.9 + (0.5 - pTiep) * 1.4;
        if (oppSide === "TAI") scoreTai += w;
        else scoreXiu += w;
        tags.push(`Mau ${curSig}->${toLabel(oppSide)}`);
      }
    }
  }

  // 5. Tin hieu phu tu MD5 (trong so nho 0.35 - 0.59)
  const md5Sig = md5MicroSignal(cur.md5);
  if (md5Sig) {
    if (md5Sig.side === "TAI") scoreTai += md5Sig.weight;
    else scoreXiu += md5Sig.weight;
  }

  const winner = scoreTai >= scoreXiu ? "TAI" : "XIU";
  const diff = Math.abs(scoreTai - scoreXiu);
  const sumScore = Math.max(0.1, scoreTai + scoreXiu);
  const ratio = diff / sumScore;
  const confidence = Math.min(82, Math.max(54, Math.round(55 + ratio * 48)));

  return {
    Du_Doan: toLabel(winner),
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
    if (cleaned.length === 0) return;

    const last = cleaned[cleaned.length - 1];
    const nextPhien = last.id + 1;
    const pred = predictComposite(cleaned);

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
