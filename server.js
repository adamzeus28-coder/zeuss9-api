const express = require("express");

if (typeof fetch !== "function") {
  console.error(
    "[LOI] Node.js cua ban qua cu (can >= 18 vi server dung fetch). Hay nang cap Node.js roi chay lai."
  );
  process.exit(1);
}

let cron = null;
try {
  cron = require("node-cron");
} catch (e) {}

let cors = null;
try {
  cors = require("cors");
} catch (e) {}

const fs = require("fs");
const path = require("path");

const app = express();
if (cors) {
  app.use(cors());
} else {
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") return res.sendStatus(200);
    next();
  });
}
app.use(express.json());
app.set("json spaces", 2);

const PORT = process.env.PORT || 3000;
const HOST = "0.0.0.0";

const ZEUSS_META = {
  brand: "ZeusS",
  admin: "@cskhzeuss9",
  hometown: "HA NOI",
  address: "Thanh pho HA NOI",
  channels: {
    shareToolFree: "https://t.me/sharedofreejoyboy",
    chatChannel: "https://t.me/hethongjoyboy36",
    notifyChannel: "https://t.me/kenhthongbao36",
  },
};

const ALGO_VERSION = "v8.1_zeuss_history_adaptive";

const API_URL =
  process.env.API_URL ||
  "https://wtxmd52.tele68.com/v1/txmd5/sessions?cp=R&cl=R&pf=web&at=4d3971b6956a5309f02b8bf55c093399";

const DATA_DIR = process.env.DATA_DIR || __dirname;
const HISTORY_FILE = path.join(DATA_DIR, "predict_history.json");
const SESSIONS_CACHE_FILE = path.join(DATA_DIR, "sessions_cache.json");

const MAX_HISTORY = 2000;
const VIEW_LIMIT = 50;

const toLabel = (r) => (r === "TAI" ? "tai" : "xiu");
const opp = (r) => (r === "TAI" ? "XIU" : "TAI");

process.on("uncaughtException", (err) =>
  console.error("[Uncaught Exception]", err.message)
);
process.on("unhandledRejection", (reason) =>
  console.error("[Unhandled Rejection]", reason)
);

function extractDiceArray(s) {
  if (!s) return null;
  const raw = s.dices || s.dice || s.xucxac || null;
  if (Array.isArray(raw) && raw.length === 3) {
    const nums = raw.map((x) => Number(x));
    if (nums.every((n) => Number.isFinite(n) && n >= 1 && n <= 6)) {
      return nums;
    }
  }
  if (s.d1 != null && s.d2 != null && s.d3 != null) {
    const nums = [Number(s.d1), Number(s.d2), Number(s.d3)];
    if (nums.every((n) => Number.isFinite(n) && n >= 1 && n <= 6)) {
      return nums;
    }
  }
  return null;
}

function normalizeResult(s, diceArr) {
  const raw = String(
    s.resultTruyenThong || s.result || s.ketQua || s.kq || ""
  ).toUpperCase();
  if (raw === "TAI" || raw === "TAI" || raw === "TÀI" || raw === "T") return "TAI";
  if (raw === "XIU" || raw === "XIU" || raw === "XỈU" || raw === "X") return "XIU";

  if (Array.isArray(diceArr) && diceArr.length === 3) {
    const sum = diceArr.reduce((a, b) => a + b, 0);
    return sum >= 11 ? "TAI" : "XIU";
  }

  const pts = Number(s.point || s.tong || 0);
  if (pts > 0) return pts >= 11 ? "TAI" : "XIU";

  return "XIU";
}

function normalizeSession(s) {
  const id = Number(s.id ?? s.phien ?? s.sessionId ?? s.round);
  if (!Number.isFinite(id) || id <= 0) return null;
  const diceArr = extractDiceArray(s);
  const resultTruyenThong = normalizeResult(s, diceArr);
  const md5 = s.md5 || s.hash || s.md5Hash || null;
  return {
    ...s,
    id,
    dices: diceArr || s.dices || s.dice || null,
    resultTruyenThong,
    md5,
  };
}

function diceOf(s) {
  if (!s) return "?-?-?";
  const d = extractDiceArray(s);
  if (d) return d.join("-");
  return "?-?-?";
}

function pointOf(s) {
  if (!s) return null;
  const d = extractDiceArray(s);
  if (d) return d.reduce((a, b) => a + b, 0);
  return s.point != null ? Number(s.point) : null;
}

let sessionArchive = [];

function loadSessionsCache() {
  try {
    if (fs.existsSync(SESSIONS_CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SESSIONS_CACHE_FILE, "utf8"));
      if (Array.isArray(raw)) {
        sessionArchive = raw.map(normalizeSession).filter(Boolean);
      }
    }
  } catch (e) {
    sessionArchive = [];
  }
}

function saveSessionsCache() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      SESSIONS_CACHE_FILE,
      JSON.stringify(sessionArchive.slice(-MAX_HISTORY))
    );
  } catch (e) {}
}

function mergeSessions(newList) {
  const map = new Map();
  for (const s of sessionArchive) {
    const ns = normalizeSession(s);
    if (ns) map.set(ns.id, ns);
  }
  for (const s of newList) {
    const ns = normalizeSession(s);
    if (ns) map.set(ns.id, ns);
  }
  sessionArchive = Array.from(map.values()).sort((a, b) => a.id - b.id);
  if (sessionArchive.length > MAX_HISTORY) {
    sessionArchive = sessionArchive.slice(-MAX_HISTORY);
  }
  saveSessionsCache();
  return sessionArchive;
}

let lastFetchError = null;

async function fetchSessions() {
  let lastErr;
  for (let i = 0; i < 6; i++) {
    try {
      const resp = await fetch(API_URL, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Accept: "application/json",
        },
        signal: AbortSignal ? AbortSignal.timeout(8000) : undefined,
      });
      const data = await resp.json();
      const candidateList = Array.isArray(data?.list)
        ? data.list
        : Array.isArray(data?.data?.list)
          ? data.data.list
          : Array.isArray(data?.sessions)
            ? data.sessions
            : null;

      if (candidateList && candidateList.length > 0) {
        lastFetchError = null;
        const normalized = candidateList.map(normalizeSession).filter(Boolean);
        normalized.sort((a, b) => a.id - b.id);
        return mergeSessions(normalized);
      }
      lastErr = new Error(
        "API tra ve khong co list phien: " + JSON.stringify(data).slice(0, 200)
      );
    } catch (e) {
      lastErr = e;
    }
    lastFetchError = lastErr ? lastErr.message : String(lastErr);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw lastErr || new Error("Khong lay duoc du lieu tu API san");
}

function runsOf(history) {
  if (!Array.isArray(history) || history.length === 0) return [];
  const rs = [];
  let s = history[0].resultTruyenThong;
  let l = 1;
  for (let i = 1; i < history.length; i++) {
    if (history[i].resultTruyenThong === s) l++;
    else {
      rs.push({ side: s, len: l });
      s = history[i].resultTruyenThong;
      l = 1;
    }
  }
  rs.push({ side: s, len: l });
  return rs;
}

function summarizeHistory(history) {
  const n = history.length;
  const last10 = history.slice(-10).map((x) => x.resultTruyenThong);
  const last20 = history.slice(-20).map((x) => x.resultTruyenThong);

  let flips10 = 0;
  for (let i = 1; i < last10.length; i++) {
    if (last10[i] !== last10[i - 1]) flips10++;
  }

  const tai10 = last10.filter((x) => x === "TAI").length;
  const xiu10 = last10.length - tai10;
  const tai20 = last20.filter((x) => x === "TAI").length;
  const xiu20 = last20.length - tai20;

  const rs = runsOf(history);
  const curRun = rs.length > 0 ? rs[rs.length - 1] : { side: "XIU", len: 0 };

  return {
    totalSessions: n,
    streakSide: curRun.side,
    streakLen: curRun.len,
    flips10,
    last10Text: last10.map((r) => (r === "TAI" ? "T" : "X")).join("-"),
    ratio10: `${tai10}T/${xiu10}X`,
    ratio20: `${tai20}T/${xiu20}X`,
    tai10,
    xiu10,
    runs: rs,
  };
}

function analyzeZeussHistory(history) {
  const n = history.length;
  if (n < 15) {
    return {
      pick: "TAI",
      confidence: 50,
      theCau: `Dang nap lich su (${n}/15 phien)`,
      khuyenNghi: "QUAN SAT - CHO NHIP",
      shouldBet: false,
      reason: "Can toi thieu 15 phien lich su de phan tich cau & hoi quy",
      historySummary: summarizeHistory(history),
    };
  }

  const summary = summarizeHistory(history);
  const cur = history[n - 1];
  const curRes = cur.resultTruyenThong;
  const oppRes = opp(curRes);
  const rawDices = extractDiceArray(cur) || [2, 4, 5];
  const dices = rawDices.slice().sort((a, b) => a - b);
  const isTriple = dices[0] === dices[1] && dices[1] === dices[2];
  const K = summary.streakLen;
  const flips10 = summary.flips10;

  if (isTriple) {
    return {
      pick: curRes,
      confidence: 50,
      theCau: `Bao dong chat ${dices.join("-")} (nhip soc)`,
      khuyenNghi: "QUAN SAT - CHO NHIP",
      shouldBet: false,
      reason:
        "Vua xuat hien bao 3 mat giong nhau -> nghi 1 phien cho on dinh lich su",
      historySummary: summary,
    };
  }

  if (flips10 >= 6) {
    const conf = Math.min(72, 63 + (flips10 - 6) * 2);
    return {
      pick: curRes,
      confidence: conf,
      theCau: `Cau bam ${flips10}/10 dao (${summary.last10Text}) -> theo nhip`,
      khuyenNghi: "DEP - NEN VAO",
      shouldBet: true,
      reason: `Lich su 10 phien co ${flips10}/10 lan dao chieu -> uu tien theo nhip phien vua xo`,
      historySummary: summary,
    };
  }

  if (n >= 60) {
    const sigMap = {};
    for (let i = 30; i < n; i++) {
      const hh = history.slice(0, i);
      const key = runsOf(hh)
        .slice(-3)
        .map((r) => r.len)
        .join(",");
      sigMap[key] = sigMap[key] || { tiep: 0, nguoc: 0 };
      if (hh[i].resultTruyenThong === hh[i - 1].resultTruyenThong) {
        sigMap[key].tiep++;
      } else {
        sigMap[key].nguoc++;
      }
    }
    const curSig = summary.runs
      .slice(-3)
      .map((r) => r.len)
      .join(",");
    const s = sigMap[curSig];
    if (s && s.tiep + s.nguoc >= 15) {
      const pTiep = s.tiep / (s.tiep + s.nguoc);
      if (pTiep >= 0.65) {
        return {
          pick: curRes,
          confidence: Math.round(50 + 25 * pTiep),
          theCau: `Khuon lich su [${curSig}] -> tiep (${s.tiep}/${s.tiep + s.nguoc})`,
          khuyenNghi: "DEP - NEN VAO",
          shouldBet: true,
          reason: `Khuon [${curSig}] trong lich su tiep dien ${s.tiep}/${s.tiep + s.nguoc} lan -> THEO`,
          historySummary: summary,
        };
      }
      if (pTiep <= 0.35) {
        return {
          pick: oppRes,
          confidence: Math.round(50 + 25 * (1 - pTiep)),
          theCau: `Khuon lich su [${curSig}] -> be (${s.nguoc}/${s.tiep + s.nguoc})`,
          khuyenNghi: "DEP - NEN VAO",
          shouldBet: true,
          reason: `Khuon [${curSig}] trong lich su gay ${s.nguoc}/${s.tiep + s.nguoc} lan -> BE`,
          historySummary: summary,
        };
      }
    }
  }

  if (K >= 4) {
    return {
      pick: oppRes,
      confidence: Math.min(70, 62 + (K - 4) * 2),
      theCau: `Be bet ${toLabel(curRes)} nhip ${K + 1} (${summary.ratio10})`,
      khuyenNghi: "DEP - NEN VAO",
      shouldBet: true,
      reason: `Chuoi bet ${toLabel(curRes)} dang dai ${K} phien trong lich su -> uu tien BE`,
      historySummary: summary,
    };
  }

  const countTai = summary.tai10;
  const skew = Math.abs(countTai - 5);
  const mrPick = countTai >= 5 ? "XIU" : "TAI";
  const mrSide = countTai >= 5 ? "xiu" : "tai";
  return {
    pick: mrPick,
    confidence: Math.min(68, 61 + skew),
    theCau: `Hoi quy lich su ${summary.ratio10} -> nghieng ${mrSide}`,
    khuyenNghi: "DEP - NEN VAO",
    shouldBet: true,
    reason: `Lich su 10 phien (${summary.ratio10}, 20 phien ${summary.ratio20}) -> hoi quy ve can bang`,
    historySummary: summary,
  };
}

const CAPITAL_CONFIG = {
  BASE_BET: 1,
  RECOVERY_BET: 2,
  COOLDOWN_ROUNDS: 2,
};

let capitalState = {
  currentStep: 1,
  inCooldown: 0,
  consecutiveLosses: 0,
  lastSettledPhien: 0,
  netUnits: 0,
};

let predictHistory = [];

function loadHistory() {
  try {
    const forceReset = process.argv.includes("--reset");
    if (fs.existsSync(HISTORY_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
        const sameVersion =
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed[0]._algoVersion === ALGO_VERSION;
        if (forceReset || !sameVersion) {
          try {
            fs.unlinkSync(HISTORY_FILE);
          } catch (e) {}
          predictHistory = [];
          capitalState = {
            currentStep: 1,
            inCooldown: 0,
            consecutiveLosses: 0,
            lastSettledPhien: 0,
            netUnits: 0,
          };
          return;
        }
        predictHistory = parsed;
      } catch (e) {
        predictHistory = [];
      }
    }
  } catch (e) {
    predictHistory = [];
  }
}

function saveHistory() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const toSave = predictHistory.slice(-MAX_HISTORY).map((h) => ({
      ...h,
      _algoVersion: ALGO_VERSION,
    }));
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(toSave, null, 2));
  } catch (e) {}
}

function settleHistory(list) {
  const map = new Map(list.map((s) => [s.id, s.resultTruyenThong]));
  let changed = false;

  for (const h of predictHistory) {
    if (h.Ket_qua === null && map.has(h.Phien)) {
      h.Ket_qua = map.get(h.Phien);
      h.Dung = h.Ket_qua === h.Du_doan;
      changed = true;

      if (h.Phien > capitalState.lastSettledPhien) {
        capitalState.lastSettledPhien = h.Phien;
        const stake = h.Muc_cuoc || 0;

        if (capitalState.inCooldown > 0) {
          capitalState.inCooldown--;
          h.Trang_thai_von = `COOLDOWN (con ${capitalState.inCooldown} phien)`;
        } else if (h.Khuyen_nghi && h.Khuyen_nghi.includes("NEN VAO")) {
          if (h.Dung) {
            capitalState.netUnits += stake || CAPITAL_CONFIG.BASE_BET;
            h.Trang_thai_von = `TAY ${capitalState.currentStep} -> THANG (+${stake || CAPITAL_CONFIG.BASE_BET}u)`;
            capitalState.currentStep = 1;
            capitalState.consecutiveLosses = 0;
          } else {
            capitalState.netUnits -= stake || CAPITAL_CONFIG.BASE_BET;
            capitalState.consecutiveLosses++;
            if (capitalState.currentStep === 1) {
              h.Trang_thai_von = `TAY 1 -> THUA (-${stake || CAPITAL_CONFIG.BASE_BET}u, chuyen Tay 2)`;
              capitalState.currentStep = 2;
            } else {
              h.Trang_thai_von = `TAY 2 -> THUA (-${stake || CAPITAL_CONFIG.RECOVERY_BET}u, CAT LO -> COOLDOWN)`;
              capitalState.currentStep = 1;
              capitalState.inCooldown = CAPITAL_CONFIG.COOLDOWN_ROUNDS;
              capitalState.consecutiveLosses = 0;
            }
          }
        } else {
          h.Trang_thai_von = "QUAN SAT (Khong dat cuoc)";
        }
      }
    }
  }

  if (changed) {
    if (predictHistory.length > MAX_HISTORY) {
      predictHistory = predictHistory.slice(-MAX_HISTORY);
    }
    saveHistory();
  }
}

function bootstrapHistoryIfEmpty(sessions) {
  if (predictHistory.length > 5 || !sessions || sessions.length < 20) return;

  predictHistory = [];
  capitalState = {
    currentStep: 1,
    inCooldown: 0,
    consecutiveLosses: 0,
    lastSettledPhien: 0,
    netUnits: 0,
  };

  for (let i = 15; i < sessions.length; i++) {
    const hist = sessions.slice(0, i);
    const targetSession = sessions[i];
    const actual = targetSession.resultTruyenThong;
    const decision = analyzeZeussHistory(hist);

    let khuyenNghi = decision.khuyenNghi;
    let nenDanh = decision.shouldBet;

    if (capitalState.inCooldown > 0) {
      capitalState.inCooldown--;
      khuyenNghi = `COOLDOWN (${capitalState.inCooldown} phien)`;
      nenDanh = false;
    }

    const tayVon = nenDanh ? capitalState.currentStep : 0;
    const mucCuoc = !nenDanh
      ? 0
      : capitalState.currentStep === 1
        ? CAPITAL_CONFIG.BASE_BET
        : CAPITAL_CONFIG.RECOVERY_BET;

    const entry = {
      Phien: targetSession.id,
      Du_doan: decision.pick,
      Ket_qua: actual,
      Dung: decision.pick === actual,
      Do_tin_cay: decision.confidence,
      The_cau: decision.theCau,
      Khuyen_nghi: khuyenNghi,
      Ly_do: decision.reason,
      Nen_danh: nenDanh,
      Tay_von: tayVon,
      Muc_cuoc: mucCuoc,
      Trang_thai_von: "",
      _algoVersion: ALGO_VERSION,
    };

    if (nenDanh) {
      if (entry.Dung) {
        capitalState.netUnits += mucCuoc;
        entry.Trang_thai_von = `TAY ${tayVon} -> THANG (+${mucCuoc}u)`;
        capitalState.currentStep = 1;
        capitalState.consecutiveLosses = 0;
      } else {
        capitalState.netUnits -= mucCuoc;
        capitalState.consecutiveLosses++;
        if (capitalState.currentStep === 1) {
          entry.Trang_thai_von = `TAY 1 -> THUA (-${mucCuoc}u, chuyen Tay 2)`;
          capitalState.currentStep = 2;
        } else {
          entry.Trang_thai_von = `TAY 2 -> THUA (-${mucCuoc}u, CAT LO -> COOLDOWN)`;
          capitalState.currentStep = 1;
          capitalState.inCooldown = CAPITAL_CONFIG.COOLDOWN_ROUNDS;
          capitalState.consecutiveLosses = 0;
        }
      }
    } else {
      entry.Trang_thai_von =
        capitalState.inCooldown > 0
          ? `COOLDOWN (${capitalState.inCooldown} phien)`
          : "QUAN SAT (Khong dat cuoc)";
    }

    predictHistory.push(entry);
  }
  saveHistory();
}

function getStats() {
  const settled = predictHistory.filter((h) => h.Dung !== null);
  const betSettled = settled.filter(
    (h) =>
      h.Nen_danh === true ||
      (h.Khuyen_nghi && h.Khuyen_nghi.includes("NEN VAO"))
  );
  let wBet = 0,
    lBet = 0,
    maxWBet = 0,
    maxLBet = 0;
  let totalBetWins = 0;

  for (const h of betSettled) {
    if (h.Dung) {
      wBet++;
      lBet = 0;
      totalBetWins++;
    } else {
      lBet++;
      wBet = 0;
    }
    if (wBet > maxWBet) maxWBet = wBet;
    if (lBet > maxLBet) maxLBet = lBet;
  }

  const winrateBet =
    betSettled.length > 0 ? (totalBetWins / betSettled.length) * 100 : 0;

  return {
    Tong_phien_da_xet: settled.length,
    So_tay_vao_lenh: betSettled.length,
    So_tay_thang: totalBetWins,
    So_tay_thua: betSettled.length - totalBetWins,
    Ti_le_thang_thuc_te: `${winrateBet.toFixed(1)}%`,
    Chuoi_thang_cao_nhat: maxWBet,
    Chuoi_thua_toi_da_khau_von: 2,
    Chuoi_thua_thuc_te: maxLBet,
    Lai_lo_don_vi: `${capitalState.netUnits >= 0 ? "+" : ""}${capitalState.netUnits}u`,
    Ky_luat_von: {
      Tay_hien_tai:
        capitalState.inCooldown > 0
          ? "COOLDOWN (Khoa cuoc)"
          : `Tay ${capitalState.currentStep}`,
      Dang_cooldown: capitalState.inCooldown > 0,
      Phien_cooldown_con_lai: capitalState.inCooldown,
    },
  };
}

function getHistoryList() {
  return predictHistory
    .filter((h) => h.Dung !== null)
    .slice(-VIEW_LIMIT)
    .reverse()
    .map((h) => {
      const isBet =
        h.Nen_danh === true ||
        (h.Khuyen_nghi && h.Khuyen_nghi.includes("NEN VAO"));
      const mark = h.Dung ? "THANG" : "THUA";
      const tag = isBet ? `[TAY ${h.Tay_von || 1}]` : "[QUAN SAT]";
      return `${tag} Phien ${h.Phien}: ${toLabel(h.Du_doan)} - ${mark} (${h.Do_tin_cay}% - ${h.The_cau})`;
    });
}

let latestState = null;
let isPredicting = false;

async function resetAllData() {
  predictHistory = [];
  capitalState = {
    currentStep: 1,
    inCooldown: 0,
    consecutiveLosses: 0,
    lastSettledPhien: 0,
    netUnits: 0,
  };
  latestState = null;

  try {
    if (fs.existsSync(HISTORY_FILE)) fs.unlinkSync(HISTORY_FILE);
  } catch (e) {}

  const sessions = await fetchSessions();
  bootstrapHistoryIfEmpty(sessions);
  await runAutoPredict();
  return getStats();
}

async function runAutoPredict() {
  if (isPredicting) return;
  isPredicting = true;
  try {
    const sessions = await fetchSessions();
    bootstrapHistoryIfEmpty(sessions);
    settleHistory(sessions);

    const curSession = sessions[sessions.length - 1];
    const nextSessionId = curSession.id + 1;

    let entry = predictHistory.find((h) => h.Phien === nextSessionId);
    if (!entry) {
      const decision = analyzeZeussHistory(sessions);

      let khuyenNghi = decision.khuyenNghi;
      let nenDanh = decision.shouldBet;

      if (capitalState.inCooldown > 0) {
        khuyenNghi = `COOLDOWN (${capitalState.inCooldown} phien)`;
        nenDanh = false;
      }

      const tayVon = nenDanh ? capitalState.currentStep : 0;
      const mucCuoc = !nenDanh
        ? 0
        : capitalState.currentStep === 1
          ? CAPITAL_CONFIG.BASE_BET
          : CAPITAL_CONFIG.RECOVERY_BET;

      entry = {
        Phien: nextSessionId,
        Du_doan: decision.pick,
        Ket_qua: null,
        Dung: null,
        Do_tin_cay: decision.confidence,
        The_cau: decision.theCau,
        Khuyen_nghi: khuyenNghi,
        Ly_do: decision.reason,
        Nen_danh: nenDanh,
        Tay_von: tayVon,
        Muc_cuoc: mucCuoc,
        Cau_lich_su: decision.historySummary,
        _algoVersion: ALGO_VERSION,
      };
      predictHistory.push(entry);
      saveHistory();
    }

    latestState = {
      cur: curSession,
      entry,
      summary: summarizeHistory(sessions),
    };
  } catch (err) {
    console.error("[AutoPredict Error]", err.message);
    lastFetchError = err.message;
  } finally {
    isPredicting = false;
  }
}

function buildResponseData() {
  if (!latestState) {
    return {
      Brand: ZEUSS_META,
      Phien: 0,
      ket_qua: "dang tai...",
      Xuc_xac: "?-?-?",
      Phien_hien_tai: 0,
      Du_doan: "dang phan tich...",
      Do_tin_cay: "0%",
      The_cau: "Dang nap lich su...",
      Khuyen_nghi: "QUAN SAT - CHO NHIP",
      Thong_ke: {
        Ti_le_thang_thuc_te: "0%",
        Chuoi_thang_cao_nhat: 0,
        Chuoi_thua_cao_nhat: 0,
        So_tay_vao_lenh: 0,
        Lai_lo_don_vi: "0u",
      },
      Ky_luat_von: { Tay_hien_tai: "Tay 1", Dang_cooldown: false },
      Lich_su: [],
      Loi_ket_noi: lastFetchError
        ? `KHONG LAY DUOC DU LIEU SAN: ${lastFetchError}`
        : null,
    };
  }

  const { cur, entry, summary } = latestState;
  const stats = getStats();

  return {
    Brand: ZEUSS_META,
    Phien: cur.id,
    ket_qua: toLabel(cur.resultTruyenThong),
    Xuc_xac: diceOf(cur),
    Diem: pointOf(cur),
    Phien_hien_tai: entry.Phien,
    Du_doan: toLabel(entry.Du_doan),
    Do_tin_cay: `${entry.Do_tin_cay}%`,
    The_cau: entry.The_cau || "Dang phan tich",
    Khuyen_nghi: entry.Khuyen_nghi || "QUAN SAT",
    Nen_danh: entry.Nen_danh,
    Tay_von: entry.Tay_von || 1,
    Ly_do: entry.Ly_do || "",
    Phan_tich_lich_su: summary
      ? {
          Tong_phien_luu: summary.totalSessions,
          Chuoi_hien_tai: `${toLabel(summary.streakSide)} x${summary.streakLen}`,
          Dao_chieu_10_phien: `${summary.flips10}/10`,
          Ty_le_10_phien: summary.ratio10,
          Ty_le_20_phien: summary.ratio20,
          Chuoi_10_phien: summary.last10Text,
        }
      : null,
    Thong_ke: {
      Ti_le_thang_thuc_te: stats.Ti_le_thang_thuc_te,
      Chuoi_thang_cao_nhat: stats.Chuoi_thang_cao_nhat,
      Chuoi_thua_cao_nhat: stats.Chuoi_thua_toi_da_khau_von,
      Chuoi_thua_thuc_te: stats.Chuoi_thua_thuc_te,
      So_tay_vao_lenh: stats.So_tay_vao_lenh,
      So_tay_thang: stats.So_tay_thang,
      So_tay_thua: stats.So_tay_thua,
      Tong_phien: stats.Tong_phien_da_xet,
      Lai_lo_don_vi: stats.Lai_lo_don_vi,
    },
    Ky_luat_von: stats.Ky_luat_von,
    Lich_su: getHistoryList(),
    Loi_ket_noi: lastFetchError,
  };
}

function formatTextOutput(data) {
  const lines = [
    `Brand: ${ZEUSS_META.brand} (${ZEUSS_META.admin})`,
    `Phien: ${data.Phien}`,
    `ket_qua: ${data.ket_qua}`,
    `Xuc_xac: ${data.Xuc_xac} (${data.Diem || 0}d)`,
    `Phien_hien_tai: ${data.Phien_hien_tai}`,
    `Du_doan: ${data.Du_doan}`,
    `Do_tin_cay: ${data.Do_tin_cay}`,
    `The_cau: ${data.The_cau}`,
    `Khuyen_nghi: ${data.Khuyen_nghi}`,
    `Von_khuyen_nghi: ${data.Ky_luat_von ? data.Ky_luat_von.Tay_hien_tai : "Tay 1"} (Max 2 tay cat lo)`,
    `Thong_ke_thuc_te: Ti_le_thang=${data.Thong_ke.Ti_le_thang_thuc_te} | Max_thang=${data.Thong_ke.Chuoi_thang_cao_nhat} | Max_thua=2 | So_tay=${data.Thong_ke.So_tay_vao_lenh} | Lai_lo=${data.Thong_ke.Lai_lo_don_vi || "0u"}`,
    "Lich_su:",
    ...(data.Lich_su && data.Lich_su.length > 0
      ? data.Lich_su.map((s) => `  - ${s}`)
      : ["  - Chua co"]),
  ];
  return lines.join("\n");
}

app.get("/", (req, res) => {
  const data = buildResponseData();
  const html = `<!DOCTYPE html>
<html lang="vi" translate="no">
<head>
  <meta charset="UTF-8">
  <meta name="google" content="notranslate">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ZEUSS MD5 LC79</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #000000;
      color: #ffffff;
      font-family: Consolas, Monaco, "Courier New", monospace;
      font-size: 14px;
      line-height: 1.55;
      padding: 16px;
    }
    .wrap {
      max-width: 720px;
      margin: 0 auto;
      background: #000000;
      border: 1px solid #ffffff;
      padding: 16px;
    }
    .section {
      border-bottom: 1px solid #ffffff;
      padding: 12px 0;
    }
    .section:last-child {
      border-bottom: none;
      padding-bottom: 0;
    }
    .section:first-child {
      padding-top: 0;
    }
    .row {
      margin: 4px 0;
      word-break: break-word;
    }
    .big {
      font-size: 22px;
      font-weight: 700;
      color: #ffffff;
    }
    button, a.link-btn {
      background: #000000;
      color: #ffffff;
      border: 1px solid #ffffff;
      padding: 6px 12px;
      font-family: inherit;
      font-size: 13px;
      text-decoration: none;
      cursor: pointer;
      display: inline-block;
      margin-right: 8px;
      margin-top: 6px;
    }
    button:hover, a.link-btn:hover {
      background: #ffffff;
      color: #000000;
    }
    .log-box {
      max-height: 300px;
      overflow-y: auto;
      background: #000000;
      border: 1px solid #ffffff;
      padding: 10px;
      margin-top: 8px;
    }
    .log-line {
      padding: 4px 0;
      border-bottom: 1px solid #333333;
    }
    .log-line:last-child {
      border-bottom: none;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="section">
      <div class="row"><strong>ZEUSS MD5 LC79</strong> | Admin: ${ZEUSS_META.admin} | Version: ${ALGO_VERSION}</div>
      <div class="row">Que quan: ${ZEUSS_META.hometown} | Dia chi: ${ZEUSS_META.address}</div>
      <div class="row">
        <button onclick="doReset()">RESET DU LIEU</button>
        <a class="link-btn" href="/api/predict">/api/predict</a>
        <a class="link-btn" href="/api/sessions">/api/sessions</a>
        <a class="link-btn" href="/text">/text</a>
      </div>
    </div>

    <div class="section">
      <div class="row">Phien ke tiep: #${data.Phien_hien_tai}</div>
      <div class="row big">Du doan: ${String(data.Du_doan).toUpperCase()} (${data.Do_tin_cay})</div>
      <div class="row">The cau: ${data.The_cau}</div>
      <div class="row">Khuyen nghi: ${data.Khuyen_nghi}</div>
      <div class="row">Ky luat von: ${data.Ky_luat_von ? data.Ky_luat_von.Tay_hien_tai : "Tay 1"} (Max 2 tay cat lo) | Lai/lo: ${data.Thong_ke.Lai_lo_don_vi || "0u"}</div>
      ${data.Phan_tich_lich_su ? `<div class="row">Lich su: ${data.Phan_tich_lich_su.Tong_phien_luu} phien | Chuoi: ${data.Phan_tich_lich_su.Chuoi_hien_tai} | 10P: ${data.Phan_tich_lich_su.Ty_le_10_phien} | 20P: ${data.Phan_tich_lich_su.Ty_le_20_phien} | Dao: ${data.Phan_tich_lich_su.Dao_chieu_10_phien}</div>` : ""}
      ${data.Ly_do ? `<div class="row">Ly do: ${data.Ly_do}</div>` : ""}
    </div>

    <div class="section">
      <div class="row">Phien vua xo: #${data.Phien}</div>
      <div class="row">Ket qua: ${String(data.ket_qua).toUpperCase()} (${data.Diem || 0}d) | Xuc xac: ${data.Xuc_xac}</div>
      ${data.Loi_ket_noi ? `<div class="row">Loi ket noi: ${data.Loi_ket_noi}</div>` : ""}
    </div>

    <div class="section">
      <div class="row">Ty le thang lenh: ${data.Thong_ke.Ti_le_thang_thuc_te} | So tay vao lenh: ${data.Thong_ke.So_tay_vao_lenh}</div>
      <div class="row">Chuoi thang cao nhat: ${data.Thong_ke.Chuoi_thang_cao_nhat} tay | Chuoi thua toi da: 2 tay</div>
    </div>

    <div class="section">
      <div class="row"><strong>Lich su (${data.Lich_su.length}):</strong></div>
      <div class="log-box">
        ${
          data.Lich_su.length > 0
            ? data.Lich_su.map((item) => `<div class="log-line">${item}</div>`).join("")
            : `<div class="log-line">Chua co du lieu</div>`
        }
      </div>
    </div>

    <div class="section">
      <div class="row">
        <a class="link-btn" href="${ZEUSS_META.channels.shareToolFree}" target="_blank">Share Tool Free</a>
        <a class="link-btn" href="${ZEUSS_META.channels.chatChannel}" target="_blank">Kenh Chat</a>
        <a class="link-btn" href="${ZEUSS_META.channels.notifyChannel}" target="_blank">Kenh Thong Bao</a>
      </div>
    </div>
  </div>

  <script>
    async function doReset() {
      if (!confirm("Reset toan bo lich su va du doan cu?")) return;
      try {
        const resp = await fetch("/api/reset", { method: "POST" });
        const res = await resp.json();
        alert(res.message || "Da reset");
        location.reload();
      } catch (e) {
        alert("Loi reset: " + e.message);
      }
    }
    setTimeout(() => { location.reload(); }, 5000);
  </script>
</body>
</html>`;
  res.send(html);
});

app.get("/text", (req, res) => {
  const data = buildResponseData();
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.send(formatTextOutput(data));
});

app.get("/api/predict", (req, res) => {
  res.json(buildResponseData());
});

app.get("/api/sessions", (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const recent = sessionArchive.slice(-limit).reverse().map((s) => ({
    id: s.id,
    ket_qua: toLabel(s.resultTruyenThong),
    xuc_xac: diceOf(s),
    diem: pointOf(s),
    md5: s.md5 || null,
  }));
  res.json({
    brand: ZEUSS_META,
    totalCached: sessionArchive.length,
    sessions: recent,
  });
});

app.get("/api/history", (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  res.json({
    brand: ZEUSS_META,
    algoVersion: ALGO_VERSION,
    stats: getStats(),
    history: predictHistory.slice(-limit).reverse(),
  });
});

app.all("/api/reset", async (req, res) => {
  try {
    const stats = await resetAllData();
    res.json({
      success: true,
      message: `Da reset lich su thanh cong (${ALGO_VERSION}).`,
      stats,
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    brand: ZEUSS_META.brand,
    algoVersion: ALGO_VERSION,
    cachedSessions: sessionArchive.length,
    uptime: Math.round(process.uptime()),
    timestamp: Date.now(),
    loi_ket_noi: lastFetchError,
  });
});

loadSessionsCache();
loadHistory();

app.listen(PORT, HOST, () => {
  console.log(`[ZeusS MD5 Server] Running on http://${HOST}:${PORT} (${ALGO_VERSION})`);
  runAutoPredict();

  if (cron && typeof cron.schedule === "function") {
    cron.schedule("*/6 * * * * *", () => {
      runAutoPredict();
    });
  } else {
    setInterval(() => {
      runAutoPredict();
    }, 6000);
  }
});
