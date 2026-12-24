import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_FEED_URL =
  process.env.BLOG_RSS_URL ||
  "https://wumingshi271.github.io/Personal-Blog/rss.xml";
const MAX_POSTS = Number(process.env.BLOG_MAX_POSTS || 5);
const TIMEZONE = process.env.BLOG_TIMEZONE || "Asia/Shanghai";

const START_MARKER = "<!-- BLOG-POST-LIST:START -->";
const END_MARKER = "<!-- BLOG-POST-LIST:END -->";

const ENTITY_MAP = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXmlText(raw) {
  const unwrapped = raw
    .trim()
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1")
    .trim();
  return unwrapped.replace(
    /&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g,
    (match, token) => {
      if (token in ENTITY_MAP) return ENTITY_MAP[token];
      if (token.startsWith("#x") || token.startsWith("#X")) {
        return String.fromCodePoint(Number.parseInt(token.slice(2), 16));
      }
      if (token.startsWith("#")) {
        return String.fromCodePoint(Number.parseInt(token.slice(1), 10));
      }
      return match;
    }
  );
}

function extractTag(block, tag) {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeXmlText(match[1]) : "";
}

function formatDate(pubDate, timeZone = TIMEZONE) {
  const timestamp = Date.parse(pubDate);
  if (Number.isNaN(timestamp)) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(timestamp));
}

function escapeMarkdownLabel(label) {
  return label.replace(/[\\[\]]/g, "\\$&");
}

export function parseRssItems(xml, maxPosts = MAX_POSTS, timeZone = TIMEZONE) {
  const items = [];
  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const block = match[1];
    const title = extractTag(block, "title");
    const link = extractTag(block, "link");
    const pubDate = extractTag(block, "pubDate");
    if (!title || !/^https?:\/\//i.test(link)) continue;
    const timestamp = Date.parse(pubDate);
    items.push({
      title,
      link,
      date: formatDate(pubDate, timeZone),
      timestamp: Number.isNaN(timestamp) ? 0 : timestamp,
    });
  }
  return items
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, Math.max(1, maxPosts));
}

export function renderPostList(items) {
  return items
    .map(({ date, title, link }) => {
      const label = escapeMarkdownLabel(title);
      const href = link.replace(/\(/g, "%28").replace(/\)/g, "%29");
      return date
        ? `- \`${date}\` · [${label}](${href})`
        : `- [${label}](${href})`;
    })
    .join("\n");
}

export function updateReadmeContent(readme, items) {
  const start = readme.indexOf(START_MARKER);
  const end = readme.indexOf(END_MARKER);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(
      `Missing markers ${START_MARKER} / ${END_MARKER} in README.md`
    );
  }
  if (!items.length) {
    throw new Error("Refusing to overwrite README.md with 0 parsed RSS items");
  }
  const before = readme.slice(0, start + START_MARKER.length);
  const after = readme.slice(end);
  return `${before}\n${renderPostList(items)}\n${after}`;
}

async function main() {
  const response = await fetch(DEFAULT_FEED_URL, {
    headers: {
      "User-Agent": "wumingshi271-profile-sync/1.0",
      Accept: "application/rss+xml, application/xml, text/xml",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    throw new Error(
      `Failed to fetch RSS (${response.status} ${response.statusText}): ${DEFAULT_FEED_URL}`
    );
  }
  const xml = await response.text();
  const items = parseRssItems(xml, MAX_POSTS, TIMEZONE);
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    ".."
  );
  const readmePath = path.join(repoRoot, "README.md");
  const current = await readFile(readmePath, "utf8");
  const next = updateReadmeContent(current, items);
  if (next === current) {
    process.stdout.write(`README.md already up to date (${items.length} posts)\n`);
    return;
  }
  await writeFile(readmePath, next, "utf8");
  process.stdout.write(`Updated README.md with ${items.length} latest posts\n`);
}

if (import.meta.main) {
  await main();
}
