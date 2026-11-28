/**
 * Автоматическое открытие порта сервера «Бобочон» на ноутбуке владельца (по образцу «Шины»):
 *  1) Windows Firewall: `netsh advfirewall firewall add rule ... localport=3851`
 *  2) UPnP IGD (SSDP + SOAP AddPortMapping)
 *  3) NAT-PMP / PCP
 *  4) Запуск фонового Cloudflare Quick Tunnel (cloudflared.exe)
 */
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import fs from "node:fs";
import { execFile } from "node:child_process";
import { getTunnelState, startCloudflareTunnel } from "./cloudflareTunnel.mjs";

export const DEFAULT_PORT = 3851;
export const FALLBACK_GATEWAY = "192.168.1.1";
export const GATEWAY_PORTS = [1900, 5000, 49152, 5431, 80, 2869, 1080];
export const DESCRIPTION_PATHS = [
  "/rootDesc.xml",
  "/igd.xml",
  "/upnp/IGD.xml",
  "/DeviceDescription.xml",
  "/description.xml",
  "/gatedesc.xml",
  "/IGDdevicedesc.xml",
];
export const SSDP_TARGETS = [
  "urn:schemas-upnp-org:service:WANIPConnection:1",
  "urn:schemas-upnp-org:service:WANIPConnection:2",
  "urn:schemas-upnp-org:service:WANPPPConnection:1",
  "urn:schemas-upnp-org:device:InternetGatewayDevice:1",
  "upnp:rootdevice",
];
const WAN_SERVICE_RE = /urn:schemas-upnp-org:service:(WANIPConnection|WANPPPConnection):(\d+)/;
const LEASE_RENEW_MS = 30 * 60 * 1000;

const state = {
  status: "idle",
  method: null,
  port: DEFAULT_PORT,
  localIp: null,
  gateway: null,
  externalIp: null,
  firewall: "n/a",
  error: null,
  attempts: [],
  updatedAt: null,
};

let running = null;
let renewTimer = null;

export function getPortMapState() {
  return { ...state, attempts: [...state.attempts] };
}

function touch(patch) {
  Object.assign(state, patch, { updatedAt: new Date().toISOString() });
}

function note(line) {
  state.attempts.push(line);
  if (state.attempts.length > 30) state.attempts.shift();
}

const isPrivateV4 = (ip) =>
  /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);

export function pickLocalIPv4(ifaces = os.networkInterfaces(), gateway = null) {
  const all = [];
  for (const list of Object.values(ifaces)) {
    for (const a of list || []) {
      if ((a.family === "IPv4" || a.family === 4) && !a.internal && a.address) all.push(a.address);
    }
  }
  const priv = all.filter(isPrivateV4);
  if (gateway) {
    const pref = gateway.split(".").slice(0, 3).join(".") + ".";
    const hit = priv.find((ip) => ip.startsWith(pref));
    if (hit) return hit;
  }
  return priv.find((ip) => ip.startsWith("192.168.")) || priv[0] || all[0] || null;
}

function runCmd(cmd, args, timeout = 8000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = String(stdout || "");
        err.stderr = String(stderr || "");
        reject(err);
      } else resolve(String(stdout || ""));
    });
  });
}

export async function detectGateway() {
  try {
    if (process.platform === "win32") {
      const out = await runCmd("route", ["print", "-4", "0.0.0.0"], 4000);
      for (const line of String(out).split(/\r?\n/)) {
        const m = line.trim().match(/^0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s+\d+\.\d+\.\d+\.\d+\s+(\d+)/);
        if (m && m[1] !== "0.0.0.0") return m[1];
      }
    }
    if (process.platform === "linux" && fs.existsSync("/proc/net/route")) {
      const text = fs.readFileSync("/proc/net/route", "utf8");
      for (const line of String(text).split("\n").slice(1)) {
        const c = line.trim().split(/\s+/);
        if (c.length >= 3 && c[1] === "00000000" && /^[0-9A-Fa-f]{8}$/.test(c[2])) {
          const n = parseInt(c[2], 16);
          return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255].join(".");
        }
      }
    }
  } catch {
    /* fallback below */
  }
  const local = pickLocalIPv4();
  if (local) return local.split(".").slice(0, 3).join(".") + ".1";
  return FALLBACK_GATEWAY;
}

export async function ensureWindowsFirewall(port = DEFAULT_PORT) {
  if (process.platform !== "win32") return "n/a";
  const name = `Bobojon Server ${port}`;
  try {
    await runCmd("netsh", ["advfirewall", "firewall", "show", "rule", `name=${name}`], 8000);
    return "exists";
  } catch {
    /* add */
  }
  try {
    await runCmd(
      "netsh",
      ["advfirewall", "firewall", "add", "rule", `name=${name}`, "dir=in", "action=allow", "protocol=TCP", `localport=${port}`],
      10000,
    );
    return "added";
  } catch (e) {
    note(`firewall: ${(e && e.message) || e}`);
    return "failed";
  }
}

function httpRequest(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      u,
      {
        method: opts.method || "GET",
        headers: opts.headers,
        timeout: opts.timeout ?? 3000,
        rejectUnauthorized: false,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => {
          data += c;
          if (data.length > 512 * 1024) req.destroy();
        });
        res.on("end", () => resolve({ status: res.statusCode || 0, text: data }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

export function parseIgdDescription(xml, locationUrl) {
  const text = String(xml || "");
  const baseMatch = text.match(/<URLBase>\s*([^<\s]+)\s*<\/URLBase>/i);
  const base = baseMatch ? baseMatch[1] : locationUrl;
  const services = text.match(/<service>[\s\S]*?<\/service>/gi) || [];
  let best = null;
  for (const block of services) {
    const type = (block.match(/<serviceType>\s*([^<]+?)\s*<\/serviceType>/i) || [])[1];
    const ctl = (block.match(/<controlURL>\s*([^<]+?)\s*<\/controlURL>/i) || [])[1];
    if (!type || !ctl) continue;
    const m = type.match(WAN_SERVICE_RE);
    if (!m) continue;
    let controlUrl;
    try {
      controlUrl = new URL(ctl, base).toString();
    } catch {
      continue;
    }
    const rank = (m[1] === "WANIPConnection" ? 10 : 0) + Number(m[2]);
    if (!best || rank > best.rank) best = { serviceType: type, controlUrl, rank };
  }
  return best ? { serviceType: best.serviceType, controlUrl: best.controlUrl } : null;
}

const xmlEscape = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function buildSoapEnvelope(serviceType, action, args) {
  const inner = args.map(([k, v]) => `<${k}>${xmlEscape(v)}</${k}>`).join("");
  return (
    `<?xml version="1.0"?>\r\n` +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">` +
    `<s:Body><u:${action} xmlns:u="${serviceType}">${inner}</u:${action}></s:Body></s:Envelope>`
  );
}

function addPortMappingArgs({ port, internalClient, description = "Bobojon Server" }) {
  return [
    ["NewRemoteHost", ""],
    ["NewExternalPort", port],
    ["NewProtocol", "TCP"],
    ["NewInternalPort", port],
    ["NewInternalClient", internalClient],
    ["NewEnabled", 1],
    ["NewPortMappingDescription", description],
    ["NewLeaseDuration", 0],
  ];
}

async function soapCall(controlUrl, serviceType, action, args) {
  return httpRequest(controlUrl, {
    method: "POST",
    timeout: 5000,
    headers: {
      "content-type": 'text/xml; charset="utf-8"',
      soapaction: `"${serviceType}#${action}"`,
    },
    body: buildSoapEnvelope(serviceType, action, args),
  });
}

async function upnpAddMapping(igd, port, localIp) {
  let res = await soapCall(igd.controlUrl, igd.serviceType, "AddPortMapping", addPortMappingArgs({ port, internalClient: localIp }));
  if (res.status >= 400) {
    const args = addPortMappingArgs({ port, internalClient: localIp }).map(([k, v]) => [k, k === "NewLeaseDuration" ? 3600 : v]);
    res = await soapCall(igd.controlUrl, igd.serviceType, "AddPortMapping", args);
  }
  if (res.status >= 400) throw new Error(`SOAP HTTP ${res.status}`);
  let externalIp = null;
  try {
    const ext = await soapCall(igd.controlUrl, igd.serviceType, "GetExternalIPAddress", []);
    if (ext.status < 400) {
      externalIp = (String(ext.text).match(/<NewExternalIPAddress>\s*([\d.]+)\s*<\/NewExternalIPAddress>/i) || [])[1] || null;
    }
  } catch {
    /* ignore */
  }
  return { externalIp };
}

export function ssdpDiscover(timeoutMs = 2000) {
  return new Promise((resolve) => {
    const found = new Set();
    let sock;
    try {
      sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    } catch {
      return resolve([]);
    }
    const finish = () => {
      try {
        sock.close();
      } catch {
        /* ignore */
      }
      resolve([...found]);
    };
    sock.on("error", finish);
    sock.on("message", (msg) => {
      const m = String(msg).match(/^location:\s*(\S+)/im);
      if (m) found.add(m[1]);
    });
    sock.bind(0, () => {
      for (const st of SSDP_TARGETS) {
        const payload = Buffer.from(
          "M-SEARCH * HTTP/1.1\r\n" +
            "HOST: 239.255.255.250:1900\r\n" +
            'MAN: "ssdp:discover"\r\n' +
            "MX: 2\r\n" +
            `ST: ${st}\r\n\r\n`,
        );
        try {
          sock.send(payload, 1900, "239.255.255.250");
        } catch {
          /* ignore */
        }
      }
      setTimeout(finish, timeoutMs).unref?.();
    });
  });
}

async function findIgd(gateways) {
  const ssdp = await ssdpDiscover();
  const urls = new Set(ssdp);
  for (const gw of gateways) {
    for (const port of GATEWAY_PORTS) {
      for (const p of DESCRIPTION_PATHS) urls.add(`http://${gw}:${port}${p}`);
    }
  }
  const ordered = [...urls];
  const BATCH = 12;
  for (let i = 0; i < ordered.length; i += BATCH) {
    const results = await Promise.all(
      ordered.slice(i, i + BATCH).map(async (url) => {
        try {
          const r = await httpRequest(url, { timeout: 1500 });
          if (r.status === 200) return parseIgdDescription(r.text, url);
        } catch {
          /* ignore */
        }
        return null;
      }),
    );
    const hit = results.find(Boolean);
    if (hit) return hit;
  }
  return null;
}

async function lookupPublicIp() {
  for (const url of ["https://api.ipify.org", "https://ifconfig.me/ip"]) {
    try {
      const r = await httpRequest(url, { timeout: 3500 });
      const ip = r.text.trim();
      if (r.status === 200 && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip;
    } catch {
      /* next */
    }
  }
  return null;
}

export async function runPortMapping(opts = {}) {
  const port = Number(opts.port) || DEFAULT_PORT;
  touch({ status: "pending", port, error: null, attempts: [], method: null, firewall: process.platform === "win32" ? "pending" : "n/a" });

  const gateway = await detectGateway();
  const gateways = [...new Set([gateway, FALLBACK_GATEWAY])];
  const localIp = pickLocalIPv4(os.networkInterfaces(), gateway);
  touch({ gateway, localIp });

  const fwPromise = ensureWindowsFirewall(port).then((fw) => touch({ firewall: fw }));

  if (!localIp) {
    await fwPromise;
    touch({ status: "failed", error: "Не найден локальный IPv4-адрес" });
    return getPortMapState();
  }

  let mapped = null;
  try {
    const igd = await findIgd(gateways);
    if (igd) {
      const { externalIp } = await upnpAddMapping(igd, port, localIp);
      mapped = { method: "upnp", externalIp };
    }
  } catch (e) {
    note(`UPnP: ${e instanceof Error ? e.message : e}`);
  }

  await fwPromise;
  const externalIp = mapped?.externalIp || state.externalIp || (await lookupPublicIp());
  if (mapped) {
    touch({ status: "mapped", method: mapped.method, externalIp, error: null });
  } else {
    touch({ status: "failed", externalIp, error: null });
  }
  return getPortMapState();
}

export function startAutoPortMap(opts = {}) {
  const env = opts.env ?? process.env;
  const port = Number(opts.port) || DEFAULT_PORT;
  if (["idle", "stopped", "external"].includes(getTunnelState().status)) {
    startCloudflareTunnel({ port, env }).catch(() => {});
  }
  if (String(env.BOBOJON_UPNP ?? "") === "0") {
    touch({ status: "disabled", port });
    return Promise.resolve(getPortMapState());
  }
  if (running && !opts.force) return running;
  running = runPortMapping({ port })
    .catch((e) => {
      touch({ status: "failed", error: e instanceof Error ? e.message : String(e) });
      return getPortMapState();
    })
    .finally(() => {
      running = null;
    });
  if (!renewTimer) {
    renewTimer = setInterval(() => {
      startAutoPortMap({ port, env, force: false }).catch(() => {});
    }, LEASE_RENEW_MS);
    renewTimer.unref?.();
  }
  return running;
}

export function buildNetworkStatus(fallbackPort = DEFAULT_PORT) {
  const s = getPortMapState();
  const port = s.port || fallbackPort;
  const localIp = s.localIp || pickLocalIPv4();
  const tunnel = getTunnelState();
  return {
    tunnelUrl: tunnel.tunnelUrl,
    tunnelStatus: tunnel.status,
    tunnelError: tunnel.error,
    tunnelHealthy: tunnel.healthy,
    tunnelPort: tunnel.port,
    tunnelRestarts: tunnel.restarts,
    localIp,
    externalIp: s.externalIp,
    port,
    upnpStatus: s.status,
    lanUrl: localIp ? `http://${localIp}:${port}` : null,
    wanUrl: s.externalIp ? `http://${s.externalIp}:${port}` : null,
    method: s.method,
    gateway: s.gateway,
    firewall: s.firewall,
    error: s.error,
    updatedAt: s.updatedAt,
  };
}
