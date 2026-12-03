// Project-aware adaptation shared by the server (detection) and browser (tools, props, labels).
// Pure: no DOM, no fs. The server feeds it signals from package.json / README / file types.

/**
 * Domain themes. `keywords` score text signals (package names, README, folder names);
 * `exts` score file extensions. `tools` re-skins each robot work topic for the domain.
 */
export const THEMES = Object.freeze({
  video: {
    id: "video",
    name: "Video studio",
    landmark: "film_reel",
    keywords: [
      "video",
      "ffmpeg",
      "fluent-ffmpeg",
      "remotion",
      "timeline",
      "editing",
      "editor",
      "premiere",
      "davinci",
      "render",
      "clip",
      "subtitle",
      "hls",
      "moviepy",
      "mux",
      "codec",
      "frame",
      "storyboard",
    ],
    exts: [".mp4", ".mov", ".webm", ".mkv", ".avi", ".srt", ".vtt", ".prproj", ".aep"],
    tools: {
      mechanic: "Film splicer & reel",
      security: "Content-ID scanner",
      designer: "Colour-grading timeline slate",
      tester: "Render preview monitor",
      ai: "AI upscaler lattice",
      devops: "Render queue console",
      writer: "Storyboard & script",
    },
  },
  audio: {
    id: "audio",
    name: "Sound studio",
    landmark: "speaker_stack",
    keywords: [
      "audio",
      "music",
      "sound",
      "tone",
      "howler",
      "midi",
      "synth",
      "podcast",
      "waveform",
      "spotify",
      "mixer",
      "beat",
      "dsp",
    ],
    exts: [".wav", ".mp3", ".flac", ".ogg", ".mid", ".midi", ".aiff"],
    tools: {
      mechanic: "Patch cable & microphone",
      security: "Rights scanner",
      designer: "Waveform mixing slate",
      tester: "Spectrum analyser",
      ai: "Neural voice lattice",
      devops: "Mastering console",
      writer: "Lyric & score sheet",
    },
  },
  game: {
    id: "game",
    name: "Game studio",
    landmark: "arcade",
    keywords: [
      "game",
      "phaser",
      "pixi",
      "babylon",
      "three",
      "unity",
      "godot",
      "sprite",
      "level",
      "player",
      "pygame",
      "physics",
      "shader",
      "multiplayer",
    ],
    exts: [".unity", ".gd", ".tscn", ".fbx", ".glb", ".gltf", ".tmx", ".shader"],
    tools: {
      mechanic: "Controller & physics wrench",
      security: "Anti-cheat scanner",
      designer: "Level-design slate",
      tester: "Playtest monitor",
      ai: "NPC brain lattice",
      devops: "Build & ship console",
      writer: "Quest & lore codex",
    },
  },
  ai: {
    id: "ai",
    name: "AI lab",
    landmark: "gpu_rack",
    keywords: [
      "openai",
      "anthropic",
      "langchain",
      "llamaindex",
      "llama",
      "torch",
      "pytorch",
      "tensorflow",
      "transformers",
      "huggingface",
      "rag",
      "embedding",
      "embeddings",
      "llm",
      "agent",
      "agents",
      "prompt",
      "vector",
      "inference",
      "model",
      "ollama",
    ],
    exts: [".ipynb", ".pt", ".onnx", ".safetensors", ".gguf"],
    tools: {
      mechanic: "Pipeline wrench",
      security: "Prompt-injection scanner",
      designer: "Prompt-design slate",
      tester: "Eval oscilloscope",
      ai: "Neural lattice projector",
      devops: "Model deploy console",
      writer: "Model card codex",
    },
  },
  email: {
    id: "email",
    name: "Outreach post office",
    landmark: "mail_sorter",
    keywords: [
      "email",
      "mail",
      "nodemailer",
      "sendgrid",
      "mailgun",
      "postmark",
      "resend",
      "smtp",
      "imap",
      "ses",
      "newsletter",
      "outreach",
      "cold",
      "campaign",
      "campaigns",
      "inbox",
      "mjml",
      "drip",
      "sequence",
      "deliverability",
      "leads",
    ],
    exts: [".eml", ".mjml", ".mbox"],
    tools: {
      mechanic: "Envelope stamper",
      security: "Spam & DKIM scanner",
      designer: "Email template slate",
      tester: "Deliverability gauge",
      ai: "Personalisation lattice",
      devops: "Send-queue console",
      writer: "Copywriting quill",
    },
  },
  commerce: {
    id: "commerce",
    name: "Market district",
    landmark: "conveyor",
    keywords: [
      "stripe",
      "shopify",
      "cart",
      "checkout",
      "product",
      "products",
      "order",
      "orders",
      "payment",
      "payments",
      "ecommerce",
      "woocommerce",
      "inventory",
      "invoice",
      "billing",
      "subscription",
    ],
    exts: [],
    tools: {
      mechanic: "Barcode scanner",
      security: "Fraud scanner",
      designer: "Storefront slate",
      tester: "Checkout gauge",
      ai: "Recommendation lattice",
      devops: "Fulfilment console",
      writer: "Product-copy quill",
    },
  },
  data: {
    id: "data",
    name: "Data works",
    landmark: "data_silo",
    keywords: [
      "pandas",
      "numpy",
      "dbt",
      "airflow",
      "spark",
      "etl",
      "analytics",
      "dashboard",
      "warehouse",
      "bigquery",
      "snowflake",
      "duckdb",
      "jupyter",
      "metrics",
      "pipeline",
      "polars",
    ],
    exts: [".csv", ".parquet", ".ipynb", ".sql", ".avro"],
    tools: {
      mechanic: "Pipeline wrench",
      security: "PII scanner",
      designer: "Chart-design slate",
      tester: "Data-quality gauge",
      ai: "Forecast lattice",
      devops: "Scheduler console",
      writer: "Data-dictionary codex",
    },
  },
  mobile: {
    id: "mobile",
    name: "App foundry",
    landmark: "phone_tower",
    keywords: [
      "react-native",
      "expo",
      "flutter",
      "swift",
      "swiftui",
      "kotlin",
      "android",
      "ios",
      "xcode",
      "capacitor",
      "ionic",
    ],
    exts: [".swift", ".kt", ".dart", ".xcodeproj", ".gradle"],
    tools: {
      mechanic: "Device toolkit",
      security: "Permission scanner",
      designer: "Screen-design slate",
      tester: "Device-lab monitor",
      ai: "On-device model lattice",
      devops: "App-store console",
      writer: "Release-notes quill",
    },
  },
  web: {
    id: "web",
    name: "Web works",
    landmark: "browser_tower",
    keywords: [
      "react",
      "next",
      "nextjs",
      "vue",
      "nuxt",
      "svelte",
      "astro",
      "vite",
      "tailwind",
      "website",
      "frontend",
      "remix",
      "angular",
    ],
    exts: [".tsx", ".jsx", ".vue", ".svelte", ".astro", ".css", ".scss", ".html"],
    tools: {},
  },
  software: {
    id: "software",
    name: "Software works",
    landmark: "browser_tower",
    keywords: [],
    exts: [],
    tools: {},
  },
});

export const DEFAULT_THEME_ID = "software";

const BASE_TOOLS = Object.freeze({
  mechanic: "Torque wrench & arc welder",
  security: "Hex shield & laser scanner",
  designer: "Holographic UI slate & stylus",
  tester: "Oscilloscope & gauge rig",
  ai: "Neural lattice projector",
  devops: "Git crane & deploy beacon",
  writer: "Blueprint codex & quill",
});

const WORD_RE = /[a-z0-9][a-z0-9+.-]*/g;

/**
 * Score domain themes from project signals.
 * @param {{ text?: string, packages?: string[], extCounts?: Record<string, number>, dirs?: string[] }} signals
 * @returns {{ id: string, name: string, landmark: string, score: number, runnerUp: string|null }}
 */
export function detectTheme(signals = {}) {
  const words = new Map();
  const addWords = (text, weight) => {
    for (const w of String(text ?? "")
      .toLowerCase()
      .match(WORD_RE) ?? []) {
      words.set(w, (words.get(w) ?? 0) + weight);
    }
  };
  addWords(signals.text, 1);
  for (const pkg of signals.packages ?? []) {
    const name = String(pkg).toLowerCase();
    words.set(name, (words.get(name) ?? 0) + 4);
    for (const part of name.replace(/^@/, "").split(/[/._-]/)) {
      if (part.length > 2) words.set(part, (words.get(part) ?? 0) + 2);
    }
  }
  for (const d of signals.dirs ?? []) addWords(String(d).replace(/[_-]/g, " "), 3);
  const extCounts = signals.extCounts ?? {};
  const scores = [];
  for (const theme of Object.values(THEMES)) {
    if (theme.id === DEFAULT_THEME_ID) continue;
    let score = 0;
    for (const k of theme.keywords) score += Math.min(12, words.get(k) ?? 0);
    for (const ext of theme.exts) score += Math.min(10, (extCounts[ext] ?? 0) * 0.5);
    scores.push({ id: theme.id, score });
  }
  scores.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  const best = scores[0];
  // Web is the generic fallback for front-end heavy repos; specific domains must clearly win.
  const pick = best && best.score >= 6 ? best.id : DEFAULT_THEME_ID;
  const theme = THEMES[pick];
  return {
    id: theme.id,
    name: theme.name,
    landmark: theme.landmark,
    score: best?.score ?? 0,
    runnerUp: scores[1]?.score > 0 ? scores[1].id : null,
  };
}

export function themeById(id) {
  return Object.hasOwn(THEMES, id) ? THEMES[id] : THEMES[DEFAULT_THEME_ID];
}

/** Tool-rig label for a work topic, re-skinned for the project's domain. */
export function themedToolLabel(topic, themeId) {
  const theme = themeById(themeId);
  const key = Object.hasOwn(BASE_TOOLS, topic) ? topic : "mechanic";
  return theme.tools?.[key] ?? BASE_TOOLS[key];
}

/** Growth tier (0-3) from the number of source files a building or feature owns. */
export function sizeTier(files) {
  const n = Number(files);
  if (!Number.isFinite(n) || n < 8) return 0;
  if (n < 30) return 1;
  if (n < 90) return 2;
  return 3;
}

/** Pick a building shape for an auto-discovered feature folder from its name. */
export function shapeForFeature(name, files = 0) {
  const n = String(name ?? "").toLowerCase();
  if (/(auth|security|guard|permission|acl|policy|login|session)/.test(n)) return "guard_tower";
  if (/(test|spec|qa|e2e|eval)/.test(n)) return "proving_ground";
  if (/(db|data|model|schema|migration|store|repo|cache|storage|prisma)/.test(n)) return "vault";
  if (/(doc|guide|wiki|content|blog|copy|i18n|locale)/.test(n)) return "archive";
  if (/(deploy|infra|ci|ops|docker|k8s|terraform|release|build)/.test(n)) return "gatehouse";
  if (/(notif|webhook|integration|email|mail|sms|queue|event|socket|stream|sync|campaign)/.test(n))
    return "signal_post";
  if (/(ui|web|page|view|screen|component|frontend|client|app|site|layout|theme|editor)/.test(n))
    return "market_hall";
  if (/(api|server|service|backend|worker|job|engine|core|render|pipeline|processor)/.test(n))
    return "engine_house";
  return files < 8 ? "machine" : "workshop";
}
