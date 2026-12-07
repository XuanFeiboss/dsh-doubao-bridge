// src/config.ts
import z from "@deepseek-ai/schemastery";
var Config = z.object({
  enabled: z.boolean().default(true).description("\u603B\u5F00\u5173\uFF1A\u5173\u95ED\u540E\u4E0D\u6CE8\u518C\u6A21\u578B\u5206\u652F\u4E0E\u5DE5\u5177"),
  cdpPort: z.number().default(9333).min(1024).max(65535).description("\u8C46\u5305\u5BA2\u6237\u7AEF\u7684 Chrome DevTools \u8C03\u8BD5\u7AEF\u53E3"),
  autoAttach: z.boolean().default(true).description("\u63D2\u4EF6\u542F\u52A8\u65F6\u81EA\u52A8\u5C1D\u8BD5\u8FDE\u63A5\u8C46\u5305\u9875\u9762"),
  pollMs: z.number().default(1e3).min(200).max(1e4).description("\u9875\u9762\u5FEB\u7167\u8F6E\u8BE2\u95F4\u9694\uFF08\u6BEB\u79D2\uFF09"),
  maxMessages: z.number().default(200).min(20).max(2e3).description("\u5185\u5B58\u4E2D\u4FDD\u7559\u7684\u6700\u5927\u6D88\u606F\u6761\u6570"),
  waitTimeoutMs: z.number().default(12e4).min(5e3).max(6e5).description("doubao_send \u7B49\u5F85\u56DE\u590D\u7684\u9ED8\u8BA4\u8D85\u65F6\uFF08\u6BEB\u79D2\uFF09"),
  selectors: z.object({
    message: z.string().default("").description("\u6D88\u606F\u6B63\u6587\u8282\u70B9\u9009\u62E9\u5668\uFF0C\u7559\u7A7A\u81EA\u52A8\u63A2\u6D4B"),
    userMessage: z.string().default("").description("\u7528\u6237\u6D88\u606F\u5BB9\u5668\u9009\u62E9\u5668\uFF0C\u7559\u7A7A\u6309\u89D2\u8272/\u4F4D\u7F6E\u5224\u65AD"),
    input: z.string().default("").description("\u8F93\u5165\u6846\u9009\u62E9\u5668\uFF0C\u7559\u7A7A\u81EA\u52A8\u63A2\u6D4B"),
    send: z.string().default("").description("\u53D1\u9001\u6309\u94AE\u9009\u62E9\u5668\uFF0C\u7559\u7A7A\u81EA\u52A8\u63A2\u6D4B")
  }).default({ message: "", userMessage: "", input: "", send: "" }),
  desktopMode: z.union([z.const("all"), z.const("cloud-only")]).default("all").description("\u5168\u5C40\u684C\u9762\u6743\u9650\uFF1Aall=\u672C\u673A\u684C\u9762+\u4E91\u7535\u8111\uFF0Ccloud-only=\u53EA\u5141\u8BB8\u4E91\u7535\u8111"),
  debug: z.boolean().default(false).description("\u8F93\u51FA\u8FDE\u63A5\u4E0E\u89E3\u6790\u8BCA\u65AD\u65E5\u5FD7")
});

// src/adapter.ts
import { randomUUID } from "crypto";
import { brandString } from "@deepseek-ai/dsh-brand";
import {
  LlmAdapter,
  LlmError
} from "@deepseek-ai/dsh-llm";

// src/prompt.ts
var REAL_USER_SOURCE = "user";
function newPromptState() {
  return {
    sentIds: /* @__PURE__ */ new Set(),
    systemFingerprint: "",
    toolsFingerprint: "",
    skillFingerprint: "",
    pageKey: "",
    uploadedPaths: /* @__PURE__ */ new Set(),
    bootstrapped: false
  };
}
function normalizeMessages(messages) {
  return messages.map((message, index) => {
    const id = "id" in message && typeof message.id === "string" ? message.id : `anon-${String(index)}`;
    const source = "source" in message ? message.source : void 0;
    const sourceRecord = source !== void 0 && typeof source === "object" ? source : void 0;
    const sourceKind = sourceRecord !== void 0 && typeof sourceRecord["kind"] === "string" ? sourceRecord["kind"] : void 0;
    const rawEntries = sourceKind === "skill-catalog" && Array.isArray(sourceRecord?.["entries"]) ? sourceRecord["entries"] : [];
    const skillEntries = rawEntries.flatMap((entry) => {
      if (entry === null || typeof entry !== "object") return [];
      const record = entry;
      if (typeof record["name"] !== "string" || typeof record["description"] !== "string") return [];
      return [{ name: record["name"], description: record["description"] }];
    });
    return {
      id,
      role: message.role,
      content: message.content,
      ...sourceKind === void 0 || sourceKind === "" ? {} : { sourceKind },
      ..."toolCallId" in message && typeof message.toolCallId === "string" ? { toolCallId: message.toolCallId } : {},
      ..."isError" in message && message.isError === true ? { isError: true } : {},
      ...sourceKind === "skill-catalog" ? { skillEntries } : {}
    };
  });
}
function isRealUser(message) {
  if (message.role !== "user") return false;
  return message.sourceKind === void 0 || message.sourceKind === REAL_USER_SOURCE;
}
function textOf(content) {
  return content.filter((block) => block.type === "text").map((block) => block.text).join("\n").trim();
}
function imageBlocksOf(content) {
  return content.filter((block) => block.type === "image");
}
function systemText(messages) {
  return messages.filter((message) => message.role === "system" || message.role === "developer").map((message) => textOf(message.content)).filter((text2) => text2 !== "").join("\n\n");
}
function latestRealUserText(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === void 0 || !isRealUser(message)) continue;
    const text2 = textOf(message.content);
    if (text2 !== "") return text2;
  }
  return "";
}
function fingerprint(value) {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash << 5) + hash ^ value.charCodeAt(index);
  }
  return (hash >>> 0).toString(16);
}
function toolsText(tools) {
  if (tools === void 0 || tools.length === 0) return "";
  return tools.map((tool) => {
    return `- ${tool.name}: ${tool.description}
  parameters: ${JSON.stringify(tool.parameters)}`;
  }).join("\n");
}
function toolProtocol(tools) {
  if (tools === void 0 || tools.length === 0) return "";
  const hasSkillTool = tools.some((tool) => tool.name === "skill");
  return [
    "## DSH \u5DE5\u5177\u534F\u8BAE",
    "\u4F60\u53EF\u4EE5\u4F7F\u7528\u4E0B\u9762\u8FD9\u4E9B DSH \u5B98\u65B9\u5DE5\u5177\u3002\u9700\u8981\u5DE5\u5177\u65F6\uFF0C\u53EA\u8F93\u51FA\u4E00\u4E2A JSON \u5BF9\u8C61\uFF08\u53EF\u4EE5\u5305\u5728 ```json \u4EE3\u7801\u5757\u4E2D\uFF09\uFF0C\u4E0D\u8981\u8F93\u51FA\u89E3\u91CA\u6216\u524D\u540E\u7F00\uFF1A",
    '{"tool_calls":[{"name":"\u5DE5\u5177\u540D","arguments":{...}}]}',
    "arguments \u5FC5\u987B\u662F JSON \u5BF9\u8C61\uFF1B\u4E00\u6B21\u8C03\u7528\u591A\u4E2A\u5DE5\u5177\u5C31\u5728 tool_calls \u6570\u7EC4\u91CC\u653E\u591A\u4E2A\u3002",
    "\u6536\u5230\u201C\u5DE5\u5177\u7ED3\u679C\u201D\u540E\u7EE7\u7EED\uFF1A\u9700\u8981\u66F4\u591A\u5DE5\u5177\u5C31\u518D\u8F93\u51FA tool_calls\uFF0C\u5426\u5219\u76F4\u63A5\u56DE\u7B54\u7528\u6237\u3002",
    ...hasSkillTool ? ["\u5982\u679C [DSH_SKILLS] \u4E2D\u7684\u6280\u80FD\u5339\u914D\u4EFB\u52A1\uFF0C\u5148\u8C03\u7528 skill \u5DE5\u5177\u52A0\u8F7D\u5B8C\u6574\u8BF4\u660E\uFF1B\u4E0D\u8981\u628A manifest \u5F53\u6B63\u6587\uFF0C\u4E5F\u4E0D\u8981\u91CD\u590D\u52A0\u8F7D\u540C\u4E00\u6280\u80FD\u3002"] : [],
    "",
    toolsText(tools)
  ].join("\n");
}
function skillCatalogEntries(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.sourceKind === "skill-catalog" && message.skillEntries !== void 0) {
      return [...message.skillEntries];
    }
  }
  return [];
}
function skillManifestText(entries, hints = {}) {
  if (entries.length === 0) return "";
  const lines = entries.map((entry) => {
    const fallback = entry.description.split(/[。；;，,\n]/u)[0] ?? "";
    const trigger = (hints[entry.name] ?? fallback).replace(/\s+/gu, " ").replace(/\|/gu, "/").trim().slice(0, 16);
    return trigger === "" ? entry.name : `${entry.name}|${trigger}`;
  });
  return ["[DSH_SKILLS v1]", ...lines, "[/DSH_SKILLS]"].join("\n");
}
function compactSkillContent(text2) {
  return text2.replace(
    /<skill_content\s+name="([^"]+)"[^>]*>[\s\S]*?<\/skill_content>/gu,
    '<skill_content name="$1" cached="1"/>'
  );
}
function serializeBlock(block) {
  switch (block.type) {
    case "text":
      return block.text;
    case "tool-call":
      return `[ASSISTANT_TOOL_CALL] ${block.name} ${block.arguments}`;
    case "image":
      return `[IMAGE_ATTACHMENT] ${block.attachment.name ?? String(block.attachment.attachmentId)}`;
    case "file":
      return `[FILE_ATTACHMENT] ${block.attachment.name}`;
    case "reasoning":
      return "";
    default:
      return "";
  }
}
function serializeMessage(message, compactSkills = false) {
  const raw = message.content.map(serializeBlock).filter((text2) => text2.trim() !== "").join("\n");
  const body = compactSkills ? compactSkillContent(raw) : raw;
  if (body === "") return "";
  switch (message.role) {
    case "system":
    case "developer":
      return `[SYSTEM]
${body}`;
    case "user":
      return `[USER]
${body}`;
    case "assistant":
      return `[ASSISTANT]
${body}`;
    case "tool":
      return `[TOOL_RESULT call=${message.toolCallId ?? "unknown"}${message.isError === true ? " error=true" : ""}]
${body}`;
    default:
      return "";
  }
}
function historyText(messages) {
  return messages.filter((message) => message.role !== "system" && message.role !== "developer").filter((message) => message.role !== "user" || isRealUser(message)).map((message) => serializeMessage(message, true)).filter((text2) => text2 !== "").join("\n\n");
}
function bootstrapPrompt(messages, tools, skillHints = {}) {
  const system = systemText(messages);
  const history = historyText(messages);
  const latest = latestRealUserText(messages);
  const skillManifest = skillManifestText(skillCatalogEntries(messages), skillHints);
  return [
    "[DSH_NATIVE_CONTEXT]",
    "\u4F60\u6B63\u5728\u901A\u8FC7 DSH \u6A21\u578B\u5206\u652F\u5BF9\u8BDD\u3002\u4E0B\u9762\u662F DSH \u539F\u751F system prompt\u3001\u5DE5\u4F5C\u533A\u3001\u5DE5\u5177\u6E05\u5355\u548C\u5B8C\u6574\u5BF9\u8BDD\u5386\u53F2\u3002",
    "",
    system === "" ? "## DSH system prompt\n(empty)" : `## DSH system prompt
${system}`,
    "",
    toolProtocol(tools) === "" ? "## DSH \u5DE5\u5177\u534F\u8BAE\n(\u672C\u8F6E\u6CA1\u6709\u53EF\u7528\u5DE5\u5177)" : toolProtocol(tools),
    ...skillManifest === "" ? [] : ["", "## DSH \u6280\u80FD\u76EE\u5F55\uFF08\u53EA\u542B name|trigger\uFF0C\u6B63\u6587\u6309\u9700\u52A0\u8F7D\uFF09", skillManifest],
    "",
    "## DSH \u5BF9\u8BDD\u5386\u53F2",
    history === "" ? "(empty)" : history,
    "[/DSH_NATIVE_CONTEXT]",
    "",
    latest === "" ? "\u8BF7\u786E\u8BA4\u4F60\u5DF2\u8BFB\u53D6\u4EE5\u4E0A DSH \u4E0A\u4E0B\u6587\u3002" : "\u4EE5\u4E0A\u662F\u5B8C\u6574\u4E0A\u4E0B\u6587\u3002\u8BF7\u53EA\u56DE\u7B54\u6700\u540E\u4E00\u6761\u7528\u6237\u6D88\u606F\uFF1B\u4E0D\u8981\u590D\u8FF0\u4E0A\u4E0B\u6587\uFF0C\u4E0D\u8981\u89E3\u91CA\u8FD9\u4EFD\u6CE8\u5165\u8BF4\u660E\u3002"
  ].join("\n");
}
function deltaPrompt(messages, fresh, currentSystem, previousSystemFingerprint, tools, skillManifest = "", skillChanged = false) {
  const parts = [];
  if (fingerprint(currentSystem) !== previousSystemFingerprint) {
    parts.push("[DSH_CONTEXT_UPDATE]", currentSystem, "[/DSH_CONTEXT_UPDATE]", "");
  }
  if (skillChanged) {
    const manifest = skillManifest === "" ? "[DSH_SKILLS v1]\n[/DSH_SKILLS v1]" : skillManifest;
    parts.push("[DSH_SKILLS_UPDATE]", manifest, "[/DSH_SKILLS_UPDATE]", "");
  }
  parts.push("[DSH_CONTINUATION]");
  for (const message of fresh) {
    const serialized = serializeMessage(message);
    if (serialized !== "") parts.push(serialized);
  }
  const protocol = toolProtocol(tools);
  if (protocol !== "") parts.push("", protocol);
  parts.push(
    "",
    "\u8BF7\u6839\u636E\u4E0A\u9762\u7684\u65B0\u589E\u5185\u5BB9\u7EE7\u7EED\u3002\u9700\u8981\u5DE5\u5177\u65F6\u53EA\u8F93\u51FA tool_calls JSON\uFF1B\u5426\u5219\u76F4\u63A5\u56DE\u7B54\u6700\u540E\u4E00\u6761\u7528\u6237\u6D88\u606F\uFF0C\u4E0D\u8981\u91CD\u590D\u5386\u53F2\u3002"
  );
  return parts.join("\n");
}
function compactionPrompt(messages, tools) {
  return bootstrapPrompt(messages, tools).replace(
    "\u8BF7\u53EA\u56DE\u7B54\u6700\u540E\u4E00\u6761\u7528\u6237\u6D88\u606F\uFF1B\u4E0D\u8981\u590D\u8FF0\u4E0A\u4E0B\u6587\uFF0C\u4E0D\u8981\u89E3\u91CA\u8FD9\u4EFD\u6CE8\u5165\u8BF4\u660E\u3002",
    "\u8BF7\u6309\u6700\u540E\u4E00\u6761\u7528\u6237\u6D88\u606F\u7684\u8981\u6C42\u8F93\u51FA\u538B\u7F29\u6458\u8981\u3002"
  );
}
function extractFilePaths(text2) {
  const paths = /* @__PURE__ */ new Set();
  const patterns = [
    /saved at "([^"]+)"/g,
    /verbatim read-only copy saved at "([^"]+)"/g,
    /path:\s*"([^"]+)"/g,
    /"([A-Za-z]:\\[^"]+|\/[^"]+)"/g
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(text2)) !== null) {
      const value = match[1]?.trim();
      if (value !== void 0 && value !== "") paths.add(value);
    }
  }
  return [...paths];
}
function tryParseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return void 0;
  }
}
function collectCalls(value, allowed) {
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectCalls(item, allowed));
  }
  if (value === null || typeof value !== "object") return [];
  const record = value;
  if (Array.isArray(record["tool_calls"])) {
    return record["tool_calls"].flatMap((item) => collectCalls(item, allowed));
  }
  const nested = record["tool_call"];
  if (nested !== void 0 && typeof nested === "object") {
    return collectCalls(nested, allowed);
  }
  const name2 = typeof record["name"] === "string" ? record["name"] : typeof record["tool"] === "string" ? record["tool"] : void 0;
  if (name2 === void 0 || !allowed.has(name2)) return [];
  const rawArguments = record["arguments"] ?? record["args"] ?? {};
  let argumentsText;
  if (typeof rawArguments === "string") {
    const parsed = tryParseJson(rawArguments);
    if (parsed === void 0) return [];
    argumentsText = JSON.stringify(parsed);
  } else if (rawArguments !== null && typeof rawArguments === "object") {
    argumentsText = JSON.stringify(rawArguments);
  } else {
    return [];
  }
  return [{ name: name2, arguments: argumentsText }];
}
function parseCandidate(candidate, allowed) {
  const value = tryParseJson(candidate.trim());
  return value === void 0 ? [] : collectCalls(value, allowed);
}
function parseToolOutput(text2, tools) {
  const allowed = new Set((tools ?? []).map((tool) => tool.name));
  if (allowed.size === 0) return null;
  const fences = [...text2.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const fence of fences) {
    const raw = fence[1] ?? "";
    const calls = parseCandidate(raw, allowed);
    if (calls.length > 0) {
      const start2 = fence.index ?? 0;
      return {
        calls,
        prefix: text2.slice(0, start2).trim(),
        rest: text2.slice(start2 + fence[0].length).trim()
      };
    }
  }
  const tags = [...text2.matchAll(/<tool_calls?>([\s\S]*?)<\/tool_calls?>/gi)];
  for (const tag of tags) {
    const raw = tag[1] ?? "";
    const calls = parseCandidate(raw, allowed);
    if (calls.length > 0) {
      const start2 = tag.index ?? 0;
      return {
        calls,
        prefix: text2.slice(0, start2).trim(),
        rest: text2.slice(start2 + tag[0].length).trim()
      };
    }
  }
  const trimmed = text2.trim();
  const whole = parseCandidate(trimmed, allowed);
  if (whole.length > 0) return { calls: whole, prefix: "", rest: "" };
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const raw = trimmed.slice(start, end + 1);
    const calls = parseCandidate(raw, allowed);
    if (calls.length > 0) {
      return { calls, prefix: trimmed.slice(0, start).trim(), rest: trimmed.slice(end + 1).trim() };
    }
  }
  return null;
}
function looksLikeToolStart(text2) {
  const trimmed = text2.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed.startsWith("`") || trimmed.startsWith("<");
}
function attachmentPaths(message, resolveImagePath) {
  const images = imageBlocksOf(message.content);
  const paths = [];
  const notes = [];
  for (const image of images) {
    const name2 = image.attachment.name ?? String(image.attachment.attachmentId);
    const path = resolveImagePath?.(image.attachment);
    if (path !== void 0 && path !== "") {
      paths.push(path);
      notes.push(`[\u56FE\u7247 ${name2}: ${path}]`);
    } else {
      notes.push(`[\u56FE\u7247 ${name2}: DSH \u5DF2\u6536\u5230\u9644\u4EF6\uFF0C\u4F46\u5F53\u524D\u73AF\u5883\u6CA1\u6709\u53EF\u4E0A\u4F20\u8DEF\u5F84]`);
    }
  }
  const text2 = textOf(message.content);
  for (const path of extractFilePaths(text2)) {
    paths.push(path);
    notes.push(`[\u6587\u4EF6: ${path}]`);
  }
  return { images, paths, notes };
}
function isFreshInput(message) {
  return message.role === "tool" || message.role === "user" && isRealUser(message);
}

// src/adapter.ts
var PROVIDER = "doubao";
var MODEL = "doubao-web";
function estimateTokens(text2) {
  return Math.max(1, Math.ceil(text2.length / 2));
}
function titleFromPrompt(prompt) {
  const json = prompt.match(/\[[\s\S]*\]/);
  if (json !== null) {
    try {
      const parsed = JSON.parse(json[0]);
      const first = parsed.find((item) => typeof item.text === "string");
      if (first !== void 0 && typeof first.text === "string" && first.text.trim() !== "") {
        return first.text.trim().replace(/\s+/g, " ").slice(0, 24);
      }
    } catch {
    }
  }
  const compact = prompt.replace(/\s+/g, " ").trim();
  return compact === "" ? "\u8C46\u5305\u5BF9\u8BDD" : compact.slice(-24);
}
async function* titleStream(options) {
  const title = titleFromPrompt(latestRealUserText(normalizeMessages(options.messages)));
  yield { type: "block-start", index: 0, blockType: "text" };
  yield { type: "text-delta", index: 0, text: title };
  yield { type: "block-end", index: 0, block: { type: "text", text: title } };
  yield { type: "usage", usage: { inputTokens: 1, outputTokens: estimateTokens(title) } };
  yield { type: "finish", reason: { kind: "stop" } };
}
var DoubaoAdapter = class extends LlmAdapter {
  constructor(bridge, options = {}) {
    super();
    this.bridge = bridge;
    this.options = options;
  }
  bridge;
  options;
  states = /* @__PURE__ */ new Map();
  providerInfo(provider) {
    return { id: provider, name: "\u8C46\u5305" };
  }
  async listModels(provider) {
    return [{
      provider,
      id: MODEL,
      name: "\u672C\u673A\u8C46\u5305",
      description: "CDP \u6865\u63A5\u5F53\u524D\u8C46\u5305\u4F1A\u8BDD\uFF1B\u652F\u6301 DSH \u5DE5\u5177\u8C03\u7528\u3001\u9644\u4EF6\u3001workspace \u4E0E\u5386\u53F2\u6CE8\u5165",
      inputModalities: ["text", "image"],
      badge: { text: "\u672C\u673A", tone: "info" }
    }];
  }
  async resolveModel(provider, model) {
    return {
      provider,
      id: model,
      name: model === MODEL ? "\u672C\u673A\u8C46\u5305" : model,
      description: "CDP \u6865\u63A5\u5F53\u524D\u8C46\u5305\u4F1A\u8BDD\uFF1B\u652F\u6301 DSH \u5DE5\u5177\u8C03\u7528\u3001\u9644\u4EF6\u3001workspace \u4E0E\u5386\u53F2\u6CE8\u5165",
      inputModalities: ["text", "image"],
      context: { contextWindow: 64e3 },
      defaultMaxTokens: 8192,
      // DSH 可能把变化后的 system prompt 追加到历史里；适配器会把所有
      // system/developer 文本按顺序注入，因此声明 in-history 是安全的。
      systemPromptUpdate: "in-history"
    };
  }
  async *stream(options) {
    if (options.provider !== PROVIDER) {
      throw new LlmError(`\u8C46\u5305\u9002\u914D\u5668\u53EA\u63A5\u53D7 provider=${PROVIDER}`, "INVALID_REQUEST");
    }
    if (options.purpose === "session-title") {
      yield* titleStream(options);
      return;
    }
    if (options.purpose === "auto-review") {
      throw new LlmError("\u8C46\u5305\u5206\u652F\u4E0D\u4EE3\u7406 auto-review \u5B89\u5168\u5BA1\u67E5\uFF1B\u8BF7\u4F7F\u7528\u539F\u751F\u6A21\u578B\u6216\u5173\u95ED Auto \u5BA1\u67E5", "MODEL_UNSUPPORTED");
    }
    if (options.purpose !== void 0 && options.purpose !== "compaction") {
      throw new LlmError(`\u8C46\u5305\u6A21\u578B\u5206\u652F\u4E0D\u652F\u6301 ${options.purpose} \u8F85\u52A9\u8BF7\u6C42\uFF1B\u8BF7\u5207\u56DE\u539F\u751F\u6A21\u578B`, "MODEL_UNSUPPORTED");
    }
    const status = this.bridge.connected ? this.bridge.status : await this.bridge.attach();
    if (!status.connected) {
      throw new LlmError(
        `\u8C46\u5305\u672A\u8FDE\u63A5\uFF1A${status.lastError === "" ? "\u8BF7\u5148\u7528\u8C03\u8BD5\u7AEF\u53E3\u542F\u52A8\u8C46\u5305" : status.lastError}`,
        "SERVER"
      );
    }
    const messages = normalizeMessages(options.messages);
    const sessionKey = options.sessionId === void 0 ? "default" : String(options.sessionId);
    const pageKey = `${this.bridge.status.pageUrl}|${String(this.bridge.status.attachedAt)}`;
    let state = this.states.get(sessionKey);
    if (state === void 0 || state.pageKey !== pageKey) {
      state = newPromptState();
      state.pageKey = pageKey;
      this.states.set(sessionKey, state);
    }
    if (options.purpose === "compaction") {
      yield* this.streamCompaction(messages, options, state);
      return;
    }
    yield* this.streamConversation(messages, options, state);
  }
  async *streamCompaction(messages, options, state) {
    const prompt = compactionPrompt(messages, options.tools);
    const reply = await this.sendWire(prompt, [], state, options, "compaction");
    if (reply === "") throw new LlmError("\u8C46\u5305\u6CA1\u6709\u8FD4\u56DE\u538B\u7F29\u6458\u8981", "EMPTY_RESPONSE");
    state.bootstrapped = false;
    state.sentIds.clear();
    state.systemFingerprint = "";
    state.toolsFingerprint = "";
    yield { type: "block-start", index: 0, blockType: "text" };
    yield { type: "text-delta", index: 0, text: reply };
    yield { type: "block-end", index: 0, block: { type: "text", text: reply } };
    yield { type: "usage", usage: { inputTokens: estimateTokens(prompt), outputTokens: estimateTokens(reply) } };
    yield { type: "finish", reason: { kind: "stop" } };
  }
  async *streamConversation(messages, options, state) {
    const tools = options.tools ?? [];
    const system = systemText(messages);
    const skillManifest = skillManifestText(skillCatalogEntries(messages), this.options.skillHints);
    const skillFingerprint = fingerprint(skillManifest);
    const bootstrap = !state.bootstrapped;
    const skillChanged = !bootstrap && state.skillFingerprint !== skillFingerprint;
    const fresh = bootstrap ? messages : messages.filter((message) => !state.sentIds.has(message.id) && isFreshInput(message));
    const lastUser = [...messages].reverse().find((message) => isRealUser(message) && message.content.length > 0);
    let prompt;
    if (bootstrap) {
      prompt = bootstrapPrompt(messages, tools, this.options.skillHints);
    } else if (fresh.length > 0) {
      prompt = deltaPrompt(messages, fresh, system, state.systemFingerprint, tools, skillManifest, skillChanged);
    } else {
      prompt = [
        "[DSH_CONTINUATION]",
        "\u6CA1\u6709\u65B0\u7684\u7528\u6237\u6587\u672C\u6216\u5DE5\u5177\u7ED3\u679C\u3002\u8BF7\u6839\u636E\u5F53\u524D\u5BF9\u8BDD\u4E0A\u4E0B\u6587\u7EE7\u7EED\uFF1B\u5982\u679C\u4E0D\u9700\u8981\u7EE7\u7EED\uFF0C\u76F4\u63A5\u8BF4\u660E\u3002",
        toolProtocol(tools)
      ].filter((part) => part !== "").join("\n");
    }
    const attachmentMessages = bootstrap ? lastUser === void 0 ? [] : [lastUser] : fresh.filter((message) => message.role === "user");
    const wire = await this.prepareWire(prompt, attachmentMessages, state, "conversation");
    const run = this.startSend(wire, options);
    let mode = "unknown";
    let emitted = "";
    let textStarted = false;
    while (!run.done() || run.queue.length > 0) {
      if (options.signal?.aborted) throw new LlmError("\u8BF7\u6C42\u5DF2\u53D6\u6D88", "ABORTED");
      if (run.queue.length === 0) {
        await new Promise((resolve2) => setTimeout(resolve2, 80));
        continue;
      }
      const snapshot = run.queue.shift();
      if (snapshot === void 0 || snapshot.length <= emitted.length) continue;
      if (mode === "unknown") {
        mode = tools.length > 0 && looksLikeToolStart(snapshot) ? "tool" : "text";
      }
      if (mode === "text") {
        if (!textStarted) {
          yield { type: "block-start", index: 0, blockType: "text" };
          textStarted = true;
        }
        const delta = snapshot.slice(emitted.length);
        emitted = snapshot;
        if (delta !== "") yield { type: "text-delta", index: 0, text: delta };
      } else {
        emitted = snapshot;
      }
    }
    const result = await run.final;
    if (!result.ok && result.reply === "") {
      throw new LlmError((result.error ?? "") === "" ? "\u8C46\u5305\u6CA1\u6709\u8FD4\u56DE\u5185\u5BB9" : result.error, "SERVER");
    }
    const reply = result.reply;
    if (reply === "") throw new LlmError("\u8C46\u5305\u6CA1\u6709\u8FD4\u56DE\u5185\u5BB9", "EMPTY_RESPONSE");
    if (mode !== "tool") {
      if (!textStarted) {
        yield { type: "block-start", index: 0, blockType: "text" };
        textStarted = true;
      }
      if (reply.length > emitted.length) {
        yield { type: "text-delta", index: 0, text: reply.slice(emitted.length) };
      }
      yield { type: "block-end", index: 0, block: { type: "text", text: reply } };
    }
    if (bootstrap) {
      for (const message of messages) state.sentIds.add(message.id);
      state.bootstrapped = true;
    } else {
      for (const message of messages) {
        if (!state.sentIds.has(message.id) && !isFreshInput(message)) state.sentIds.add(message.id);
      }
      for (const message of fresh) state.sentIds.add(message.id);
    }
    state.systemFingerprint = fingerprint(system);
    state.toolsFingerprint = fingerprint(tools.map((tool) => `${tool.name}:${tool.description}`).join("\n"));
    state.skillFingerprint = skillFingerprint;
    const parsed = parseToolOutput(reply, tools);
    if (parsed !== null && parsed.calls.length > 0) {
      yield* this.emitToolCalls(parsed, reply, wire, mode === "text");
      return;
    }
    if (mode === "tool") {
      yield { type: "block-start", index: 0, blockType: "text" };
      yield { type: "text-delta", index: 0, text: reply };
      yield { type: "block-end", index: 0, block: { type: "text", text: reply } };
    }
    yield { type: "usage", usage: { inputTokens: estimateTokens(wire), outputTokens: estimateTokens(reply) } };
    yield { type: "finish", reason: { kind: "stop" } };
  }
  async prepareWire(prompt, attachmentMessages, state, kind) {
    const notes = [];
    const paths = [];
    for (const message of attachmentMessages) {
      const collected = attachmentPaths(message, this.options.resolveImagePath);
      paths.push(...collected.paths);
      notes.push(...collected.notes);
    }
    const uniquePaths = [...new Set(paths)].filter((path) => !state.uploadedPaths.has(path)).slice(0, 8);
    if (uniquePaths.length > 0) {
      const uploaded = await this.bridge.uploadFiles(uniquePaths);
      if (uploaded.ok) {
        for (const path of uniquePaths) state.uploadedPaths.add(path);
      } else {
        notes.push(`[\u9644\u4EF6\u4E0A\u4F20\u5931\u8D25\uFF1A${uploaded.error ?? "\u672A\u77E5\u9519\u8BEF"}]`);
      }
    }
    const wire = notes.length === 0 ? prompt : `${prompt}

[DSH_ATTACHMENTS]
${notes.join("\n")}`;
    this.options.log?.(`[doubao-adapter] ${kind} prompt ${String(wire.length)} chars, ${String(uniquePaths.length)} attachments`);
    return wire;
  }
  startSend(wire, options) {
    const queue = [];
    let done = false;
    const final = this.bridge.send(wire, {
      wait: true,
      onUpdate: (reply) => {
        queue.push(reply);
      },
      ...options.signal === void 0 ? {} : { signal: options.signal }
    }).finally(() => {
      done = true;
    });
    return { queue, final, done: () => done };
  }
  async sendWire(prompt, attachmentMessages, state, options, kind) {
    const wire = await this.prepareWire(prompt, attachmentMessages, state, kind);
    const result = await this.startSend(wire, options).final;
    if (!result.ok && result.reply === "") {
      throw new LlmError((result.error ?? "") === "" ? "\u8C46\u5305\u6CA1\u6709\u8FD4\u56DE\u5185\u5BB9" : result.error, "SERVER");
    }
    if (result.reply === "") throw new LlmError("\u8C46\u5305\u6CA1\u6709\u8FD4\u56DE\u5185\u5BB9", "EMPTY_RESPONSE");
    return result.reply;
  }
  async *emitToolCalls(parsed, reply, prompt, textAlreadyEmitted) {
    let index = textAlreadyEmitted ? 1 : 0;
    if (!textAlreadyEmitted && parsed.prefix !== "") {
      yield { type: "block-start", index, blockType: "text" };
      yield { type: "text-delta", index, text: parsed.prefix };
      yield { type: "block-end", index, block: { type: "text", text: parsed.prefix } };
      index += 1;
    }
    for (const call of parsed.calls) {
      const id = brandString(`doubao-${randomUUID()}`);
      yield { type: "block-start", index, blockType: "tool-call" };
      yield { type: "tool-call-delta", index, id, name: call.name, argumentsDelta: call.arguments };
      yield {
        type: "block-end",
        index,
        block: { type: "tool-call", id, name: call.name, arguments: call.arguments }
      };
      index += 1;
    }
    yield {
      type: "usage",
      usage: { inputTokens: estimateTokens(prompt), outputTokens: estimateTokens(reply) }
    };
    yield { type: "finish", reason: { kind: "tool-calls" } };
  }
};

// src/bridge/injected.ts
function buildBridgeScript(cfg) {
  return `(${bridgeMain.toString()})(${JSON.stringify(cfg)});`;
}
function bridgeMain(CFG) {
  const VERSION = 3;
  const w = window;
  if (w.__DSH_DOUBAO__ !== void 0 && w.__DSH_DOUBAO__.version === VERSION) {
    w.__DSH_DOUBAO__.configure(CFG);
    return;
  }
  let cfg = CFG;
  let revision = 1;
  const norm = (value) => String(value ?? "").replace(/\u200b/g, "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").trim();
  const qsa = (sel) => {
    if (sel === "") return [];
    try {
      return Array.from(document.querySelectorAll(sel));
    } catch {
      return [];
    }
  };
  const visible = (el) => {
    if (el === null || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0;
  };
  const blobOf = (el) => {
    let cls = "";
    try {
      cls = typeof el.className === "string" ? el.className : String(el.className?.baseVal ?? "");
    } catch {
      cls = "";
    }
    const tid = el.getAttribute?.("data-testid") ?? "";
    const role = el.getAttribute?.("data-role") ?? "";
    return `${cls} ${el.id} ${tid} ${role}`.toLowerCase();
  };
  const USER_RE = /(send[\s_-]?message|message[\s_-]?send|user[\s_-]?message|message[\s_-]?user|chat[\s_-]?user|user[\s_-]?bubble|human[\s_-]?message|question[\s_-]?content)/;
  const AI_RE = /(assistant|answer[\s_-]?content|receive[\s_-]?message|message[\s_-]?receive|ai[\s_-]?message|message[\s_-]?ai|bot[\s_-]?message|markdown[\s_-]?body|response[\s_-]?content)/;
  const roleOf = (el) => {
    let node = el;
    let depth = 0;
    while (node !== null && depth < 14) {
      const blob = blobOf(node);
      if (cfg.userMessage !== "") {
        try {
          if (node.matches(cfg.userMessage)) return "user";
        } catch {
        }
      }
      if (USER_RE.test(blob)) return "user";
      if (AI_RE.test(blob)) return "assistant";
      node = node.parentElement;
      depth += 1;
    }
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    if (rect.width > 0 && rect.width < vw * 0.72 && rect.left > vw * 0.26) return "user";
    return "assistant";
  };
  const messageNodes = () => {
    const pick = (sel) => qsa(sel).filter(visible);
    let list = [];
    if (cfg.message !== "") list = pick(cfg.message);
    if (list.length === 0) list = pick('[data-testid="message_text_content"]');
    if (list.length === 0) list = pick('[data-testid*="message_text" i]');
    if (list.length === 0) list = pick('[data-testid*="message-content" i]');
    if (list.length === 0) {
      const main = document.querySelector('[data-testid="chat_route_layout"] main') ?? document.querySelector("main");
      if (main !== null) list = Array.from(main.querySelectorAll('[class*="markdown" i]'));
      list = list.filter(visible);
    }
    const set = new Set(list);
    return list.filter((el) => {
      let p = el.parentElement;
      while (p !== null) {
        if (set.has(p)) return false;
        p = p.parentElement;
      }
      return true;
    });
  };
  const isStreaming = () => {
    const selectors = [
      '[data-testid="stop-button"]',
      'button[aria-label*="\u505C\u6B62"]',
      'button[aria-label*="Stop" i]',
      '[class*="stop-generat" i]'
    ];
    for (const sel of selectors) {
      if (qsa(sel).some(visible)) return true;
    }
    return false;
  };
  const findInput = () => {
    const selectors = [
      cfg.input,
      '[data-testid="chat_input_input"] .tiptap.ProseMirror',
      ".tiptap.ProseMirror",
      '[data-testid="chat_input"] [contenteditable="true"]',
      '[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"]',
      "textarea"
    ];
    for (const sel of selectors) {
      if (sel === "") continue;
      const el = qsa(sel).find(visible);
      if (el !== void 0) return el;
    }
    return null;
  };
  const findSend = () => {
    const selectors = [
      cfg.send,
      "#flow-end-msg-send",
      "#flow-end-msg-send *",
      '[data-testid="send-button"]',
      'button[aria-label*="\u53D1\u9001"]',
      'button[aria-label*="Send" i]',
      'button[type="submit"]'
    ];
    for (const sel of selectors) {
      if (sel === "") continue;
      const list = qsa(sel).filter((el) => {
        if (!visible(el)) return false;
        if (el instanceof HTMLButtonElement && el.disabled) return false;
        if (el.getAttribute("aria-disabled") === "true") return false;
        return true;
      });
      if (list.length > 0) return list[list.length - 1] ?? null;
    }
    return null;
  };
  const focusInput = () => {
    const el = findInput();
    if (el === null) return { ok: false, error: "INPUT_NOT_FOUND" };
    el.scrollIntoView({ block: "center" });
    el.focus();
    try {
      el.click();
    } catch {
    }
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      el.select();
    } else {
      const selection = window.getSelection();
      if (selection !== null) {
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand("delete");
      }
    }
    return { ok: true, tag: el.tagName, cls: blobOf(el).slice(0, 160) };
  };
  const inputText = () => {
    const el = findInput();
    if (el === null) return "";
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return norm(el.value);
    return norm(el.innerText);
  };
  const fill = async (text2) => {
    const focused = focusInput();
    if (focused.ok !== true) return focused;
    const el = findInput();
    if (el === null) return { ok: false, error: "INPUT_NOT_FOUND" };
    await new Promise((resolve2) => setTimeout(resolve2, 60));
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter?.call(el, text2);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      const ok = document.execCommand("insertText", false, text2);
      if (ok !== true || norm(el.innerText) === "") {
        el.textContent = text2;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text2 }));
      }
    }
    await new Promise((resolve2) => setTimeout(resolve2, 80));
    return { ok: inputText() !== "", text: inputText().slice(0, 200), tag: el.tagName };
  };
  const submit = () => {
    const btn = findSend();
    if (btn !== null) {
      btn.click();
      return { ok: true, via: "button", cls: blobOf(btn).slice(0, 120) };
    }
    const el = findInput();
    if (el !== null) {
      const options = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
      el.dispatchEvent(new KeyboardEvent("keydown", options));
      el.dispatchEvent(new KeyboardEvent("keypress", options));
      el.dispatchEvent(new KeyboardEvent("keyup", options));
      return { ok: true, via: "enter" };
    }
    return { ok: false, error: "SEND_NOT_FOUND" };
  };
  const snapshot = () => {
    const nodes = messageNodes();
    const messages = [];
    nodes.forEach((el, index) => {
      const text2 = norm(el.innerText ?? el.textContent ?? "");
      if (text2 === "") return;
      messages.push({ id: `m${index}`, role: roleOf(el), text: text2 });
    });
    return {
      ok: true,
      url: location.href,
      title: document.title,
      messages,
      streaming: isStreaming(),
      inputReady: findInput() !== null,
      sendReady: findSend() !== null,
      revision
    };
  };
  const findRuntimeButton = () => {
    const nodes = Array.from(document.querySelectorAll('button, [role="button"], [role="menuitem"], div, span'));
    const candidates = nodes.filter((el) => {
      if (!visible(el)) return false;
      const text2 = norm(el.innerText ?? el.textContent ?? "");
      if (text2 !== "\u672C\u5730\u7535\u8111" && text2 !== "\u4E91\u7535\u8111") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 8 && rect.height > 8 && rect.width < 420 && rect.height < 100;
    });
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return ra.width * ra.height - rb.width * rb.height;
    });
    return candidates[0] ?? null;
  };
  const clickNode = (el) => {
    try {
      el.scrollIntoView({ block: "center" });
    } catch {
    }
    const rect = el.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2
    };
    try {
      el.dispatchEvent(new PointerEvent("pointerdown", init));
    } catch {
    }
    try {
      el.dispatchEvent(new MouseEvent("mousedown", init));
    } catch {
    }
    try {
      el.dispatchEvent(new MouseEvent("mouseup", init));
    } catch {
    }
    try {
      el.click();
    } catch {
    }
  };
  const findTextNode = (needle) => {
    const nodes = Array.from(document.querySelectorAll('button, [role="button"], [role="menuitem"], a, div, span'));
    const candidates = nodes.filter((el) => {
      if (!visible(el)) return false;
      const text2 = norm(el.innerText ?? el.textContent ?? "");
      if (text2 !== needle) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 6 && rect.height > 6 && rect.width < 460 && rect.height < 120;
    });
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return ra.width * ra.height - rb.width * rb.height;
    });
    return candidates[0] ?? null;
  };
  const cloudStatus = () => {
    const runtime = findRuntimeButton();
    const runtimeText = runtime === null ? "" : norm(runtime.innerText ?? runtime.textContent ?? "");
    return {
      ok: true,
      mode: runtimeText === "\u4E91\u7535\u8111" ? "cloud" : runtimeText === "\u672C\u5730\u7535\u8111" ? "local" : "unknown",
      runtimeText,
      inputReady: findInput() !== null,
      sendReady: findSend() !== null,
      url: location.href,
      title: document.title,
      body: norm(document.body?.innerText ?? "").slice(0, 300)
    };
  };
  const ensureCloudRuntime = async () => {
    const before = cloudStatus();
    if (before.inputReady === true && before.mode === "cloud") return { ...before, changed: false };
    if (findRuntimeButton() === null && findTextNode("\u5DE5\u4F5C\u4EFB\u52A1") !== null) {
      clickNode(findTextNode("\u5DE5\u4F5C\u4EFB\u52A1"));
      await new Promise((resolve2) => setTimeout(resolve2, 1200));
    }
    const runtime = findRuntimeButton();
    if (runtime !== null && norm(runtime.innerText ?? runtime.textContent ?? "") !== "\u4E91\u7535\u8111") {
      clickNode(runtime);
      await new Promise((resolve2) => setTimeout(resolve2, 350));
    }
    const cloud = findTextNode("\u4E91\u7535\u8111");
    if (cloud !== null) {
      clickNode(cloud);
      await new Promise((resolve2) => setTimeout(resolve2, 1e3));
    } else if (norm(document.body?.innerText ?? "").includes("\u4E91\u7535\u8111")) {
      const nodes = Array.from(document.querySelectorAll('[role="menuitem"], button, div'));
      const hit = nodes.find((el) => {
        if (!visible(el)) return false;
        const text2 = norm(el.innerText ?? el.textContent ?? "");
        if (text2 !== "\u4E91\u7535\u8111" && !text2.startsWith("\u4E91\u7535\u8111")) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 6 && rect.height > 6 && rect.width < 460 && rect.height < 100;
      });
      if (hit !== void 0) {
        clickNode(hit);
        await new Promise((resolve2) => setTimeout(resolve2, 1e3));
      }
    }
    const after = cloudStatus();
    return { ...after, changed: true };
  };
  const probe = () => {
    const count = (sel) => {
      try {
        return document.querySelectorAll(sel).length;
      } catch {
        return -1;
      }
    };
    const describe = (el) => {
      if (el === null) return null;
      const rect = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        id: el.id,
        cls: String(el.className).slice(0, 200),
        testid: el.getAttribute("data-testid"),
        aria: el.getAttribute("aria-label"),
        text: norm(el.innerText).slice(0, 120),
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }
      };
    };
    const nodes = messageNodes();
    const samples = nodes.slice(-5).map((el) => ({
      role: roleOf(el),
      ...describe(el)
    }));
    const buttons = Array.from(document.querySelectorAll("button"));
    const sendCandidates = buttons.filter((btn) => visible(btn)).filter((btn) => /send|发送/i.test(`${btn.getAttribute("aria-label") ?? ""} ${btn.id} ${String(btn.className)}`)).slice(0, 8).map((btn) => describe(btn));
    return {
      ok: true,
      url: location.href,
      title: document.title,
      input: describe(findInput()),
      send: describe(findSend()),
      sendCandidates,
      counts: {
        message_nodes: nodes.length,
        message_text_content: count('[data-testid="message_text_content"]'),
        message_testid_any: count('[data-testid*="message" i]'),
        message_class_any: count('[class*="message" i]'),
        markdown_class_any: count('[class*="markdown" i]'),
        contenteditable: count('[contenteditable="true"]'),
        textarea: count("textarea"),
        buttons: count("button")
      },
      testIds: Array.from(new Set(Array.from(document.querySelectorAll("[data-testid]")).map((el) => el.getAttribute("data-testid") ?? ""))).filter((id) => /message|chat|input|send/i.test(id)).slice(0, 60),
      samples
    };
  };
  const configure = (next) => {
    cfg = next;
    revision += 1;
  };
  const observer = new MutationObserver(() => {
    revision += 1;
  });
  const start = () => {
    if (document.body !== null) {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    } else {
      window.setTimeout(start, 300);
    }
  };
  start();
  w.__DSH_DOUBAO__ = {
    version: VERSION,
    configure,
    snapshot,
    probe,
    focusInput,
    fill,
    submit,
    inputText,
    cloudStatus,
    ensureCloudRuntime
  };
}

// src/bridge/cdp.ts
var CdpClient = class _CdpClient {
  ws;
  nextId = 1;
  pending = /* @__PURE__ */ new Map();
  closed = false;
  constructor(ws) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      const raw = typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8");
      let frame;
      try {
        frame = JSON.parse(raw);
      } catch {
        return;
      }
      if (typeof frame.id !== "number") return;
      const call = this.pending.get(frame.id);
      if (call === void 0) return;
      this.pending.delete(frame.id);
      clearTimeout(call.timer);
      if (frame.error !== void 0) {
        call.reject(new Error(`CDP ${String(frame.error.message ?? "error")}${frame.error.data === void 0 ? "" : `: ${frame.error.data}`}`));
      } else {
        call.resolve(frame.result);
      }
    });
    ws.addEventListener("close", () => {
      this.closed = true;
      for (const [, call] of this.pending) {
        clearTimeout(call.timer);
        call.reject(new Error("CDP connection closed"));
      }
      this.pending.clear();
    });
    ws.addEventListener("error", () => {
    });
  }
  static async connect(wsUrl, timeoutMs = 1e4) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve2, reject) => {
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
        }
        reject(new Error(`CDP WebSocket \u8FDE\u63A5\u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve2();
      }, { once: true });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket \u8FDE\u63A5\u5931\u8D25"));
      }, { once: true });
    });
    return new _CdpClient(ws);
  }
  get isClosed() {
    return this.closed;
  }
  async send(method, params = {}, timeoutMs = 2e4) {
    if (this.closed) throw new Error("CDP \u8FDE\u63A5\u5DF2\u5173\u95ED");
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return await new Promise((resolve2, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} \u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          resolve2(value);
        },
        reject,
        timer
      });
      try {
        this.ws.send(payload);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
  /** 在页面主世界求值，按值返回；异常会变成 rejection。 */
  async evaluate(expression, timeoutMs = 2e4) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    }, timeoutMs);
    if (result.exceptionDetails !== void 0) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "\u9875\u9762\u811A\u672C\u5F02\u5E38";
      throw new Error(detail.slice(0, 600));
    }
    return result.result?.value;
  }
  close() {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
    }
  }
};
async function listCdpTargets(port, timeoutMs = 2500) {
  const response = await fetch(`http://127.0.0.1:${String(port)}/json/list`, {
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`CDP /json/list \u8FD4\u56DE HTTP ${String(response.status)}`);
  const data = await response.json();
  return Array.isArray(data) ? data : [];
}
async function cdpVersion(port, timeoutMs = 1500) {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) return void 0;
    return await response.json();
  } catch {
    return void 0;
  }
}
function pickDoubaoTarget(targets) {
  const pages = targets.filter((target) => target.type === "page" && typeof target.webSocketDebuggerUrl === "string");
  const score = (target) => {
    const text2 = `${target.url} ${target.title}`.toLowerCase();
    let value = 0;
    if (text2.includes("doubao")) value += 10;
    if (text2.includes("\u8C46\u5305")) value += 10;
    if (text2.includes("flow")) value += 3;
    if (text2.startsWith("devtools://")) value -= 100;
    if (text2.includes("chrome://")) value -= 50;
    return value;
  };
  return pages.sort((a, b) => score(b) - score(a))[0];
}

// src/bridge/manager.ts
var DoubaoBridge = class {
  cdp = null;
  target = null;
  config;
  log;
  lastSent = "";
  lastUploads = [];
  state = {
    connected: false,
    port: 0,
    pageUrl: "",
    pageTitle: "",
    rev: 0,
    updatedAt: 0,
    streaming: false,
    inputReady: false,
    sendReady: false,
    messages: [],
    lastError: "",
    attachedAt: 0
  };
  constructor(config, log = () => {
  }) {
    this.config = config;
    this.log = log;
  }
  get status() {
    return { ...this.state, messages: [...this.state.messages] };
  }
  /** 最近一次真正填进豆包输入框的完整文本，供诊断/测试使用。 */
  get lastSentText() {
    return this.lastSent;
  }
  /** 最近一次成功塞进豆包 file input 的附件路径。 */
  get lastUploadedFiles() {
    return [...this.lastUploads];
  }
  get connected() {
    return this.state.connected && this.cdp !== null && !this.cdp.isClosed;
  }
  /** 尝试连接并注入；已连接时直接返回当前状态。 */
  async attach(port = this.config.cdpPort) {
    if (this.connected && this.state.port === port) return this.status;
    await this.detach();
    try {
      let targets = await listCdpTargets(port);
      let target = pickDoubaoTarget(targets);
      const deadline = Date.now() + 1e4;
      while (Date.now() < deadline) {
        const looksDoubao = target !== void 0 && /doubao|豆包/i.test(`${target.url} ${target.title}`);
        if (looksDoubao) break;
        this.log(`[doubao-bridge] waiting target: ${targets.filter((item) => item.type === "page").map((item) => item.url).join(" | ")}`);
        await new Promise((resolve2) => setTimeout(resolve2, 400));
        targets = await listCdpTargets(port);
        target = pickDoubaoTarget(targets);
      }
      if (target === void 0 || target.webSocketDebuggerUrl === void 0) {
        throw new Error(`\u7AEF\u53E3 ${String(port)} \u4E0A\u6CA1\u6709\u627E\u5230\u8C46\u5305\u9875\u9762\uFF1B\u5F53\u524D ${String(targets.length)} \u4E2A target`);
      }
      const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
      await cdp.send("Runtime.enable");
      const waitDeadline = Date.now() + 15e3;
      while (Date.now() < waitDeadline) {
        const doc = await cdp.evaluate("({ href: location.href, ready: document.readyState })").catch(() => void 0);
        if (doc?.href !== void 0 && doc.href !== "about:blank" && doc.ready !== "loading") break;
        await new Promise((resolve2) => setTimeout(resolve2, 350));
      }
      const script = buildBridgeScript(this.config.selectors);
      await cdp.evaluate(script);
      let version = await cdp.evaluate("window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version");
      if (version === void 0) {
        await new Promise((resolve2) => setTimeout(resolve2, 600));
        await cdp.evaluate(script);
        version = await cdp.evaluate("window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version");
      }
      if (version === void 0) throw new Error("\u6CE8\u5165\u811A\u672C\u672A\u751F\u6548\uFF1A\u9875\u9762\u91CC\u627E\u4E0D\u5230 __DSH_DOUBAO__");
      const inputDeadline = Date.now() + 25e3;
      while (Date.now() < inputDeadline) {
        const mounted = await cdp.evaluate('!!document.querySelector(".tiptap.ProseMirror, textarea, [contenteditable="true"]")').catch(() => false);
        if (mounted) break;
        await new Promise((resolve2) => setTimeout(resolve2, 500));
      }
      const liveUrl = await cdp.evaluate("location.href").catch(() => target.url);
      const liveTitle = await cdp.evaluate("document.title").catch(() => target.title);
      this.cdp = cdp;
      this.target = target;
      this.state = {
        ...this.state,
        connected: true,
        port,
        pageUrl: liveUrl,
        pageTitle: liveTitle,
        lastError: "",
        attachedAt: Date.now()
      };
      this.log(`[doubao-bridge] attached ${liveUrl} via :${String(port)} (bridge v${String(version)})`);
      await this.refresh();
      return this.status;
    } catch (error) {
      this.state = {
        ...this.state,
        connected: false,
        port,
        lastError: error instanceof Error ? error.message : String(error)
      };
      return this.status;
    }
  }
  async detach() {
    if (this.cdp !== null) {
      try {
        await this.cdp.evaluate("window.__DSH_DOUBAO__ && (window.__DSH_DOUBAO__.version = 0)");
      } catch {
      }
      this.cdp.close();
    }
    this.cdp = null;
    this.target = null;
    this.state = { ...this.state, connected: false, attachedAt: 0 };
  }
  /** 拉一次页面快照并更新状态。 */
  async refresh() {
    if (this.cdp === null) return this.status;
    try {
      let raw;
      try {
        raw = await this.cdp.evaluate("window.__DSH_DOUBAO__.snapshot()");
      } catch (error) {
        const version = await this.cdp.evaluate("window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version").catch(() => void 0);
        if (version !== void 0) throw error;
        await this.cdp.evaluate(buildBridgeScript(this.config.selectors));
        raw = await this.cdp.evaluate("window.__DSH_DOUBAO__.snapshot()");
      }
      const messages = Array.isArray(raw.messages) ? raw.messages.slice(-this.config.maxMessages) : [];
      const changed = messages.length !== this.state.messages.length || messages.some((message, index) => {
        const previous = this.state.messages[index];
        return previous === void 0 || previous.text !== message.text || previous.role !== message.role;
      });
      this.state = {
        ...this.state,
        connected: true,
        pageUrl: typeof raw.url === "string" ? raw.url : this.state.pageUrl,
        pageTitle: typeof raw.title === "string" ? raw.title : this.state.pageTitle,
        streaming: raw.streaming === true,
        inputReady: raw.inputReady === true,
        sendReady: raw.sendReady === true,
        messages,
        rev: changed ? this.state.rev + 1 : this.state.rev,
        updatedAt: Date.now(),
        lastError: raw.ok === false ? String(raw.error ?? "snapshot failed") : ""
      };
    } catch (error) {
      this.state = {
        ...this.state,
        connected: false,
        lastError: error instanceof Error ? error.message : String(error)
      };
    }
    return this.status;
  }
  async probe() {
    if (this.cdp === null) {
      const status = await this.attach();
      if (!status.connected) return { ok: false, error: status.lastError };
    }
    try {
      return await this.cdp.evaluate("window.__DSH_DOUBAO__.probe()");
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  /** 读取豆包工作当前运行环境（本地电脑/云电脑）。 */
  async cloudStatus() {
    if (!this.connected) {
      const status = await this.attach();
      if (!status.connected) return { ok: false, mode: "unknown", inputReady: false, sendReady: false, url: "", title: "", body: "", error: status.lastError };
    }
    try {
      return await this.cdp.evaluate("window.__DSH_DOUBAO__.cloudStatus()");
    } catch (error) {
      return { ok: false, mode: "unknown", inputReady: false, sendReady: false, url: "", title: "", body: "", error: error instanceof Error ? error.message : String(error) };
    }
  }
  /** 切到豆包工作 → 工作任务 → 云电脑。已经处于云电脑时直接返回。 */
  async ensureCloudRuntime() {
    if (!this.connected) {
      const status = await this.attach();
      if (!status.connected) return { ok: false, mode: "unknown", inputReady: false, sendReady: false, url: "", title: "", body: "", error: status.lastError };
    }
    try {
      const result = await this.cdp.evaluate("window.__DSH_DOUBAO__.ensureCloudRuntime()");
      if (result.mode !== "cloud") {
        return { ...result, ok: false, error: result.error ?? "\u6CA1\u6709\u627E\u5230\u4E91\u7535\u8111\u5165\u53E3\uFF1B\u8BF7\u786E\u8BA4\u8C46\u5305\u5DE5\u4F5C\u5DF2\u767B\u5F55\u5E76\u6253\u5F00\u201C\u5DE5\u4F5C\u4EFB\u52A1\u201D" };
      }
      return result;
    } catch (error) {
      return { ok: false, mode: "unknown", inputReady: false, sendReady: false, url: "", title: "", body: "", error: error instanceof Error ? error.message : String(error) };
    }
  }
  /** 填写输入框；先走页面内 execCommand，失败再用 CDP Input.insertText。 */
  async fill(text2) {
    if (this.cdp === null) return { ok: false, method: "none", error: "\u672A\u8FDE\u63A5\u8C46\u5305\u9875\u9762" };
    try {
      const result = await this.cdp.evaluate(
        `window.__DSH_DOUBAO__.fill(${JSON.stringify(text2)})`
      );
      if (result?.ok === true) return { ok: true, method: "execCommand" };
      const focus = await this.cdp.evaluate("window.__DSH_DOUBAO__.focusInput()");
      if (focus?.ok !== true) return { ok: false, method: "none", error: focus?.error ?? result?.error ?? "INPUT_NOT_FOUND" };
      await this.cdp.send("Input.insertText", { text: text2 });
      const current = await this.cdp.evaluate("window.__DSH_DOUBAO__.inputText()");
      if (current.trim() === "") return { ok: false, method: "insertText", error: "\u8F93\u5165\u6846\u4ECD\u4E3A\u7A7A" };
      return { ok: true, method: "insertText" };
    } catch (error) {
      return { ok: false, method: "none", error: error instanceof Error ? error.message : String(error) };
    }
  }
  /** 提交当前输入（发送按钮优先，回退 Enter）。 */
  async submit() {
    if (this.cdp === null) return { ok: false, error: "\u672A\u8FDE\u63A5\u8C46\u5305\u9875\u9762" };
    try {
      const result = await this.cdp.evaluate("window.__DSH_DOUBAO__.submit()");
      if (result?.ok === true) return { ok: true, via: result.via };
      return { ok: false, error: result?.error ?? "SEND_NOT_FOUND" };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  /**
   * 发一条消息并等待豆包回复。
   * 以“发送前的消息条数”为基线，等新的 assistant 消息出现且连续两次不变。
   */
  async send(text2, options = {}) {
    const wait = options.wait !== false;
    const timeoutMs = options.timeoutMs ?? this.config.waitTimeoutMs;
    if (!this.connected) {
      const status = await this.attach();
      if (!status.connected) {
        return { ok: false, sent: false, reply: "", waitedMs: 0, error: status.lastError };
      }
    }
    const before = await this.refresh();
    if (options.signal?.aborted === true) return { ok: false, sent: false, reply: "", waitedMs: 0, error: "\u8BF7\u6C42\u5DF2\u53D6\u6D88" };
    const baseline = before.messages.length;
    const filled = await this.fill(text2);
    if (!filled.ok) return { ok: false, sent: false, reply: "", waitedMs: 0, error: filled.error ?? "\u586B\u5199\u5931\u8D25" };
    this.lastSent = text2;
    await new Promise((resolve2) => setTimeout(resolve2, 120));
    const submitted = await this.submit();
    if (!submitted.ok) return { ok: false, sent: false, reply: "", waitedMs: 0, error: submitted.error ?? "\u53D1\u9001\u5931\u8D25" };
    if (!wait) return { ok: true, sent: true, reply: "", waitedMs: 0, via: submitted.via };
    const started = Date.now();
    let lastText = "";
    let stable = 0;
    let sawNew = false;
    while (Date.now() - started < timeoutMs) {
      if (options.signal?.aborted) {
        options.onUpdate?.(lastText, false);
        return { ok: false, sent: true, reply: lastText, waitedMs: Date.now() - started, via: submitted.via, error: "\u8BF7\u6C42\u5DF2\u53D6\u6D88" };
      }
      await new Promise((resolve2) => setTimeout(resolve2, 700));
      const snapshot = await this.refresh();
      if (!snapshot.connected) break;
      const newMessages = snapshot.messages.slice(baseline);
      const assistant = [...newMessages].reverse().find((message) => message.role === "assistant");
      if (assistant !== void 0 && assistant.text !== "") {
        sawNew = true;
        if (assistant.text === lastText && snapshot.streaming === false) {
          stable += 1;
        } else {
          stable = 0;
          if (assistant.text !== lastText) options.onUpdate?.(assistant.text, snapshot.streaming);
          lastText = assistant.text;
        }
        if (stable >= 2) {
          options.onUpdate?.(assistant.text, false);
          return { ok: true, sent: true, reply: assistant.text, waitedMs: Date.now() - started, via: submitted.via };
        }
      }
    }
    options.onUpdate?.(lastText, false);
    return {
      ok: sawNew,
      sent: true,
      reply: lastText,
      waitedMs: Date.now() - started,
      via: submitted.via,
      error: sawNew ? "\u7B49\u5F85\u56DE\u590D\u8D85\u65F6\uFF0C\u5DF2\u8FD4\u56DE\u5F53\u524D\u6700\u540E\u4E00\u6BB5\u5185\u5BB9" : "\u7B49\u5F85\u56DE\u590D\u8D85\u65F6\uFF0C\u6CA1\u6709\u68C0\u6D4B\u5230\u65B0\u7684\u56DE\u590D"
    };
  }
  /**
   * 把本机绝对路径的附件塞进豆包页面的 file input。
   *
   * DSH 和豆包必须在同一台机器上（或路径在豆包机器上可见）；否则
   * `DOM.setFileInputFiles` 会失败，适配器会退化为把路径写进提示词。
   */
  async uploadFiles(paths) {
    if (paths.length === 0) return { ok: true, count: 0 };
    if (!this.connected) {
      const status = await this.attach();
      if (!status.connected) return { ok: false, count: 0, error: status.lastError };
    }
    try {
      await this.cdp.send("DOM.enable");
      let nodeId = await this.findFileInputNode();
      if (nodeId === 0) {
        await this.cdp.evaluate(`(() => {
          const nodes = Array.from(document.querySelectorAll('button, [role="button"], [role="menuitem"]'));
          const hit = nodes.find((node) => {
            const el = node;
            const text = String(el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '');
            const rect = el.getBoundingClientRect();
            return rect.width > 1 && rect.height > 1 && /\u4E0A\u4F20|\u9644\u4EF6|\u6587\u4EF6|\u56FE\u7247|plus|upload|attach/i.test(text);
          });
          if (hit) { hit.click(); return true; }
          return false;
        })()`).catch(() => false);
        await new Promise((resolve2) => setTimeout(resolve2, 800));
        nodeId = await this.findFileInputNode();
      }
      if (nodeId === 0) return { ok: false, count: 0, error: "\u8C46\u5305\u9875\u9762\u6CA1\u6709\u627E\u5230 input[type=file]\uFF1B\u53EF\u80FD\u662F\u5BA2\u6237\u7AEF\u4E0D\u652F\u6301\u4E0A\u4F20\u6216\u9700\u8981\u5148\u70B9\u201C+\u201D" };
      try {
        await this.cdp.send("DOM.setFileInputFiles", { files: paths, nodeId });
      } catch (error) {
        let count = 0;
        for (const path of paths) {
          await this.cdp.send("DOM.setFileInputFiles", { files: [path], nodeId });
          count += 1;
          await new Promise((resolve2) => setTimeout(resolve2, 250));
        }
        await new Promise((resolve2) => setTimeout(resolve2, 800));
        return { ok: count > 0, count, ...count === 0 ? { error: error instanceof Error ? error.message : String(error) } : {} };
      }
      await new Promise((resolve2) => setTimeout(resolve2, 1200));
      this.lastUploads = [...paths];
      return { ok: true, count: paths.length };
    } catch (error) {
      return { ok: false, count: 0, error: error instanceof Error ? error.message : String(error) };
    }
  }
  async findFileInputNode() {
    if (this.cdp === null) return 0;
    try {
      const doc = await this.cdp.send("DOM.getDocument", { depth: -1, pierce: true });
      const rootId = doc.root?.nodeId;
      if (rootId === void 0) return 0;
      const found = await this.cdp.send("DOM.querySelector", {
        nodeId: rootId,
        selector: 'input[type="file"]'
      });
      return found.nodeId ?? 0;
    } catch {
      return 0;
    }
  }
  /** 提供端口诊断，不建立连接。 */
  async diagnosePort(port = this.config.cdpPort) {
    const version = await cdpVersion(port);
    if (version === void 0) return { ok: false, error: `127.0.0.1:${String(port)} \u4E0D\u662F\u53EF\u7528\u7684 CDP \u7AEF\u53E3` };
    try {
      const targets = await listCdpTargets(port);
      return { ok: true, version, targets };
    } catch (error) {
      return { ok: false, version, error: error instanceof Error ? error.message : String(error) };
    }
  }
};

// src/tools.ts
import { defineTool } from "@deepseek-ai/dsh-tools";

// src/system.ts
import { execFile } from "child_process";
import { existsSync, readdirSync } from "fs";
import { join } from "path";
import { promisify } from "util";
var execFileAsync = promisify(execFile);
async function listDoubaoProcesses() {
  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], { maxBuffer: 8 * 1024 * 1024 });
      return stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "").map((line) => {
        const cells = line.split('","').map((cell) => cell.replace(/^"|"$/g, ""));
        return { pid: Number(cells[1] ?? 0), name: cells[0] ?? "", command: "" };
      }).filter((item) => /doubao/i.test(item.name));
    } catch {
      return [];
    }
  }
  try {
    const { stdout } = await execFileAsync("ps", ["-eo", "pid=,comm=,args="], { maxBuffer: 8 * 1024 * 1024 });
    return stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => /doubao/i.test(line)).map((line) => {
      const match = /^(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      return {
        pid: Number(match?.[1] ?? 0),
        name: match?.[2] ?? "",
        command: match?.[3] ?? ""
      };
    });
  } catch {
    return [];
  }
}
function findDoubaoExe() {
  if (process.platform !== "win32") return "";
  const local = process.env.LOCALAPPDATA ?? "";
  const candidates = [
    join(local, "Doubao", "Application", "Doubao.exe"),
    join(local, "DoubaoWork", "Application", "DoubaoWork.exe"),
    join(local, "Programs", "Doubao", "Doubao.exe"),
    join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Doubao", "Doubao.exe"),
    join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Doubao", "Doubao.exe")
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  const appDir = join(local, "Doubao", "Application");
  if (existsSync(appDir)) {
    try {
      const versions = readdirSync(appDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().reverse();
      for (const version of versions) {
        const exe = join(appDir, version, "Doubao.exe");
        if (existsSync(exe)) return exe;
      }
    } catch {
    }
  }
  return "";
}
async function launchDoubao(port, waitMs = 25e3) {
  if (process.platform !== "win32") {
    return { ok: false, exe: "", port, error: "\u81EA\u52A8\u542F\u52A8\u53EA\u652F\u6301 Windows\uFF1B\u5176\u4ED6\u7CFB\u7EDF\u8BF7\u624B\u52A8\u4EE5\u8C03\u8BD5\u7AEF\u53E3\u542F\u52A8\u8C46\u5305" };
  }
  const existing = await listDoubaoProcesses();
  if (existing.length > 0) {
    return {
      ok: false,
      exe: findDoubaoExe(),
      port,
      error: "\u8C46\u5305\u5DF2\u7ECF\u5728\u8FD0\u884C\uFF1B\u8BF7\u5148\u5B8C\u5168\u9000\u51FA\u8C46\u5305\uFF08\u6258\u76D8\u4E5F\u9000\u51FA\uFF09\uFF0C\u518D\u8C03\u7528 doubao_attach \u7684 launch=true\uFF0C\u6216\u624B\u52A8\u5E26 --remote-debugging-port \u542F\u52A8"
    };
  }
  const exe = findDoubaoExe();
  if (exe === "") return { ok: false, exe, port, error: "\u6CA1\u6709\u627E\u5230 Doubao.exe\uFF0C\u8BF7\u5728\u914D\u7F6E\u91CC\u624B\u52A8\u6307\u5B9A\u542F\u52A8\u547D\u4EE4" };
  const { spawn } = await import("child_process");
  const child = spawn(exe, [`--remote-debugging-port=${String(port)}`, "--remote-allow-origins=*"], {
    detached: true,
    stdio: "ignore",
    windowsHide: false
  });
  child.unref();
  const started = Date.now();
  while (Date.now() - started < waitMs) {
    const version = await cdpVersion(port, 1e3);
    if (version !== void 0) return { ok: true, exe, port };
    await new Promise((resolve2) => setTimeout(resolve2, 800));
  }
  return { ok: false, exe, port, error: `\u5DF2\u542F\u52A8 ${exe}\uFF0C\u4F46 ${String(Math.round(waitMs / 1e3))} \u79D2\u5185\u8C03\u8BD5\u7AEF\u53E3\u6CA1\u6709\u8D77\u6765\uFF1B\u5BA2\u6237\u7AEF\u53EF\u80FD\u7981\u7528\u4E86 DevTools` };
}
async function doctor(port) {
  const processes = await listDoubaoProcesses();
  const version = await cdpVersion(port);
  let targets = [];
  if (version !== void 0) {
    try {
      targets = await listCdpTargets(port);
    } catch {
      targets = [];
    }
  }
  const portOpen = version !== void 0;
  const exePath = findDoubaoExe();
  let hint;
  if (portOpen) {
    hint = targets.some((target) => /doubao|豆包/i.test(`${target.url} ${target.title}`)) ? "\u8C03\u8BD5\u7AEF\u53E3\u53EF\u7528\uFF0C\u4E14\u627E\u5230\u4E86\u8C46\u5305\u9875\u9762\uFF1B\u53EF\u4EE5\u76F4\u63A5 doubao_attach" : "\u8C03\u8BD5\u7AEF\u53E3\u53EF\u7528\uFF0C\u4F46\u6CA1\u6709\u627E\u5230\u8C46\u5305\u9875\u9762\uFF1B\u8BF7\u786E\u8BA4\u8C46\u5305\u5DF2\u6253\u5F00\u5BF9\u8BDD\u9875";
  } else if (processes.length > 0) {
    hint = "\u8C46\u5305\u5728\u8FD0\u884C\uFF0C\u4F46\u6CA1\u6709\u5F00\u8C03\u8BD5\u7AEF\u53E3\u3002\u9700\u8981\u5B8C\u5168\u9000\u51FA\u540E\u7528 --remote-debugging-port \u91CD\u542F\uFF1B\u63D2\u4EF6\u4E0D\u4F1A\u81EA\u52A8\u6740\u8FDB\u7A0B";
  } else {
    hint = "\u8C46\u5305\u6CA1\u6709\u8FD0\u884C\uFF1B\u53EF\u4EE5\u8C03\u7528 doubao_attach\uFF08launch=true\uFF09\u5C1D\u8BD5\u5E26\u8C03\u8BD5\u7AEF\u53E3\u542F\u52A8";
  }
  return { os: process.platform, processes, exePath, portOpen, targets, hint };
}

// src/policy.ts
import { existsSync as existsSync2, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join as join2, resolve, sep } from "path";
var DESKTOP_POLICY_FILE = ".dsh/doubao-bridge.json";
function isDesktopMode(value) {
  return value === "all" || value === "cloud-only";
}
function policyPath(root) {
  return join2(root, DESKTOP_POLICY_FILE);
}
function readWorkspacePolicy(workspacePath, globalMode) {
  const file = policyPath(workspacePath);
  const workspaceMode = readWorkspaceMode(workspacePath);
  if (workspaceMode !== void 0) {
    return { mode: workspaceMode, source: "workspace", workspacePath, file };
  }
  return { mode: globalMode, source: "global", workspacePath, file };
}
function writeWorkspacePolicy(workspacePath, mode) {
  if (!isDesktopMode(mode)) throw new Error(`invalid desktop mode: ${String(mode)}`);
  const file = policyPath(workspacePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ desktopMode: mode }, null, 2) + "\n", "utf8");
  return { mode, source: "workspace", workspacePath, file };
}
function readWorkspaceMode(root) {
  if (root === void 0) return void 0;
  const file = policyPath(root);
  if (!existsSync2(file)) return void 0;
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (value === null || typeof value !== "object") return void 0;
    const mode = value["desktopMode"];
    return isDesktopMode(mode) ? mode : void 0;
  } catch {
    return void 0;
  }
}
function findWorkspaceRoot(workspaces, cwd) {
  const target = resolve(cwd);
  const matches = workspaces.map((workspace) => resolve(workspace.path)).filter((root) => target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)).sort((left, right) => right.length - left.length);
  return matches[0];
}
function createDesktopPolicy(host) {
  async function rootOf(agent, signal) {
    let cwd;
    try {
      if (agent !== void 0 && host.workingDirectory !== void 0) {
        cwd = await host.workingDirectory.ensure(agent, signal);
      }
    } catch {
      return void 0;
    }
    if (cwd === void 0) return void 0;
    return findWorkspaceRoot(host.workspaceRegistry?.list() ?? [], cwd) ?? resolve(cwd);
  }
  return {
    async resolve(agent, signal) {
      const workspacePath = await rootOf(agent, signal);
      if (workspacePath === void 0) return { mode: host.globalMode, source: "global" };
      return readWorkspacePolicy(workspacePath, host.globalMode);
    },
    async set(agent, mode, signal) {
      if (!isDesktopMode(mode)) throw new Error(`invalid desktop mode: ${String(mode)}`);
      const workspacePath = await rootOf(agent, signal);
      if (workspacePath === void 0) throw new Error("\u5F53\u524D\u4F1A\u8BDD\u6CA1\u6709\u53EF\u7528 workspace\uFF0C\u65E0\u6CD5\u5199\u5165\u684C\u9762\u6743\u9650");
      return writeWorkspacePolicy(workspacePath, mode);
    }
  };
}

// src/tools.ts
function text(value) {
  return [{ type: "text", text: value }];
}
var LOCAL_DENIED = "\u5F53\u524D workspace \u53EA\u5141\u8BB8\u4E91\u7535\u8111\uFF1B\u672C\u673A\u684C\u9762\u5DE5\u5177\u5DF2\u7981\u7528\u3002\u8BF7\u7528 doubao_cloud_task\uFF0C\u6216\u5148\u8C03\u7528 doubao_desktop_policy \u5207\u56DE all\u3002";
async function desktopPolicy(policy, exec) {
  return policy.resolve(exec.agent, exec.signal);
}
async function localDenied(policy, exec) {
  return (await desktopPolicy(policy, exec)).mode === "cloud-only" ? LOCAL_DENIED : void 0;
}
function policyText(state) {
  const mode = state.mode === "cloud-only" ? "\u53EA\u5141\u8BB8\u4E91\u7535\u8111" : "\u5141\u8BB8\u5168\u90E8\u684C\u9762";
  const source = state.source === "workspace" ? "workspace \u8986\u76D6" : "\u63D2\u4EF6\u9ED8\u8BA4";
  return [`\u684C\u9762\u6743\u9650\uFF1A${mode}\uFF08${source}\uFF09`, `\u914D\u7F6E\uFF1A${state.file ?? "(\u672A\u627E\u5230 workspace \u914D\u7F6E\u6587\u4EF6)"}`].join("\n");
}
function statusText(status) {
  const lines = [
    `\u8FDE\u63A5\uFF1A${status.connected ? "\u5DF2\u8FDE\u63A5" : "\u672A\u8FDE\u63A5"}`,
    `\u7AEF\u53E3\uFF1A${status.port === 0 ? "(\u672A\u8BBE\u7F6E)" : String(status.port)}`,
    `\u9875\u9762\uFF1A${status.pageTitle === "" ? "(\u672A\u77E5)" : status.pageTitle}`,
    `URL\uFF1A${status.pageUrl === "" ? "(\u672A\u77E5)" : status.pageUrl}`,
    `\u6D88\u606F\uFF1A${String(status.messages.length)} \u6761\uFF0Crev ${String(status.rev)}`,
    `\u8F93\u5165\u6846\uFF1A${status.inputReady ? "\u53EF\u7528" : "\u672A\u627E\u5230"}\uFF1B\u53D1\u9001\u6309\u94AE\uFF1A${status.sendReady ? "\u53EF\u7528" : "\u56DE\u9000 Enter"}`
  ];
  if (status.lastError !== "") lines.push(`\u6700\u8FD1\u9519\u8BEF\uFF1A${status.lastError}`);
  return lines.join("\n");
}
function messagesText(status, limit) {
  const list = status.messages.slice(-limit);
  if (list.length === 0) return "\u5F53\u524D\u9875\u9762\u6CA1\u6709\u6293\u5230\u6D88\u606F\u3002\u5148\u8FD0\u884C doubao_probe \u770B\u9009\u62E9\u5668\u3002";
  return list.map((message, index) => {
    const who = message.role === "user" ? "\u6211" : "\u8C46\u5305";
    return `[${String(index + 1)}] ${who}\uFF1A${message.text}`;
  }).join("\n\n");
}
function createTools(bridge, policy) {
  return [
    defineTool({
      name: "doubao_status",
      description: "\u67E5\u770B\u8C46\u5305\u6865\u7684\u8FDE\u63A5\u72B6\u6001\u3001\u5F53\u524D\u9875\u9762\u3001\u6293\u5230\u7684\u6D88\u606F\u6761\u6570\u4E0E\u6700\u8FD1\u9519\u8BEF\u3002\u53EA\u8BFB\uFF0C\u4E0D\u4F1A\u64CD\u4F5C\u8C46\u5305\u3002",
      parameters: {},
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            connected: { type: "boolean" },
            port: { type: "number" },
            messageCount: { type: "number" },
            lastError: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          const policyLine = result.desktopMode === void 0 ? "" : `
\u684C\u9762\u6743\u9650\uFF1A${result.desktopMode === "cloud-only" ? "\u53EA\u5141\u8BB8\u4E91\u7535\u8111" : "\u5141\u8BB8\u5168\u90E8\u684C\u9762"}\uFF08${result.policySource === "workspace" ? "workspace \u8986\u76D6" : "\u63D2\u4EF6\u9ED8\u8BA4"}\uFF09`;
          return text(statusText(result) + policyLine);
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1F50C} \u67E5\u770B\u8C46\u5305\u6865\u72B6\u6001" }),
      async execute(_args, exec) {
        const status = bridge.connected ? await bridge.refresh() : bridge.status;
        const desktop = await desktopPolicy(policy, exec);
        return {
          connected: status.connected,
          port: status.port,
          messageCount: status.messages.length,
          lastError: status.lastError,
          pageUrl: status.pageUrl,
          pageTitle: status.pageTitle,
          inputReady: status.inputReady,
          sendReady: status.sendReady,
          messages: status.messages,
          rev: status.rev,
          updatedAt: status.updatedAt,
          streaming: status.streaming,
          attachedAt: status.attachedAt,
          desktopMode: desktop.mode,
          policySource: desktop.source,
          policyFile: desktop.file
        };
      }
    }),
    defineTool({
      name: "doubao_attach",
      description: "\u8FDE\u63A5\u8C46\u5305\u5BA2\u6237\u7AEF/\u7F51\u9875\u7684 CDP \u8C03\u8BD5\u7AEF\u53E3\u5E76\u6CE8\u5165\u6865\u63A5\u811A\u672C\u3002\u53EF\u9009 launch=true\uFF0C\u5728 Windows \u4E0A\u5E26\u8C03\u8BD5\u7AEF\u53E3\u542F\u52A8\u8C46\u5305\uFF08\u8C46\u5305\u672A\u8FD0\u884C\u65F6\u624D\u6709\u6548\uFF09\u3002",
      parameters: {
        port: { type: "number", description: "CDP \u7AEF\u53E3\uFF0C\u9ED8\u8BA4\u7528\u63D2\u4EF6\u914D\u7F6E\u7684 9333" },
        launch: { type: "boolean", description: "\u662F\u5426\u5C1D\u8BD5\u542F\u52A8\u8C46\u5305\uFF1B\u5DF2\u6709\u5B9E\u4F8B\u65F6\u4E0D\u4F1A\u6740\u8FDB\u7A0B\uFF0C\u53EA\u4F1A\u62A5\u9519" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            connected: { type: "boolean" },
            port: { type: "number" },
            messageCount: { type: "number" },
            lastError: { type: "string" },
            launchError: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          const head = statusText(result);
          return text(result.launchError === void 0 ? head : `${head}
\u542F\u52A8\uFF1A${result.launchError}`);
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1F517} \u8FDE\u63A5\u8C46\u5305" }),
      async execute(args, exec) {
        const input = args;
        const port = input.port ?? bridge.status.port ?? 9333;
        const denied = await localDenied(policy, exec);
        if (denied !== void 0) {
          return { connected: false, port, messageCount: 0, lastError: denied, pageUrl: "", pageTitle: "", inputReady: false, sendReady: false, messages: [], rev: 0, updatedAt: "", streaming: false, attachedAt: 0 };
        }
        let launchError;
        let status = await bridge.attach(port);
        if (!status.connected && input.launch === true) {
          const launched = await launchDoubao(port);
          if (!launched.ok) {
            launchError = launched.error;
          } else {
            status = await bridge.attach(port);
          }
        }
        if (!status.connected && launchError === void 0) {
          const info = await doctor(port);
          launchError = info.hint;
        }
        return {
          connected: status.connected,
          port: status.port,
          messageCount: status.messages.length,
          lastError: status.lastError,
          pageUrl: status.pageUrl,
          pageTitle: status.pageTitle,
          inputReady: status.inputReady,
          sendReady: status.sendReady,
          messages: status.messages,
          rev: status.rev,
          updatedAt: status.updatedAt,
          streaming: status.streaming,
          attachedAt: status.attachedAt,
          ...launchError === void 0 ? {} : { launchError }
        };
      }
    }),
    defineTool({
      name: "doubao_probe",
      description: "\u63A2\u6D4B\u8C46\u5305\u9875\u9762\u7684 DOM\uFF1A\u8F93\u5165\u6846\u3001\u53D1\u9001\u6309\u94AE\u3001\u6D88\u606F\u8282\u70B9\u6570\u91CF\u4E0E\u524D\u51E0\u6761\u6837\u672C\u3002\u8C46\u5305\u6539\u7248\u540E\u5148\u7528\u5B83\u5B9A\u4F4D\u65B0\u9009\u62E9\u5668\u3002",
      parameters: {},
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            url: { type: "string" },
            title: { type: "string" },
            error: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.ok !== true) return text(`\u63A2\u6D4B\u5931\u8D25\uFF1A${result.error ?? "\u672A\u77E5\u9519\u8BEF"}`);
          return text([
            `\u9875\u9762\uFF1A${result.title ?? ""} ${result.url ?? ""}`,
            `\u8F93\u5165\u6846\uFF1A${JSON.stringify(result.input ?? null)}`,
            `\u53D1\u9001\u6309\u94AE\uFF1A${JSON.stringify(result.send ?? null)}`,
            `\u8BA1\u6570\uFF1A${JSON.stringify(result.counts ?? {})}`,
            `\u6837\u672C\uFF1A${JSON.stringify(result.samples ?? [], null, 2).slice(0, 1800)}`
          ].join("\n"));
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1F50D} \u63A2\u6D4B\u8C46\u5305\u9875\u9762" }),
      async execute(_args, exec) {
        const denied = await localDenied(policy, exec);
        if (denied !== void 0) return { ok: false, error: denied };
        return await bridge.probe();
      }
    }),
    defineTool({
      name: "doubao_history",
      description: "\u8BFB\u53D6\u8C46\u5305\u5F53\u524D\u5BF9\u8BDD\u9875\u6700\u8FD1\u7684\u6D88\u606F\uFF08\u9ED8\u8BA4 20 \u6761\uFF0C\u6700\u591A 200 \u6761\uFF09\u3002\u53EA\u8BFB\u3002",
      parameters: {
        limit: { type: "number", description: "\u8FD4\u56DE\u6700\u8FD1\u591A\u5C11\u6761\uFF0C\u9ED8\u8BA4 20" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            count: { type: "number" },
            messages: { type: "array", items: { type: "object", additionalProperties: true } }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.ok !== true || result.status === void 0) return text(`\u8BFB\u53D6\u5931\u8D25\uFF1A${result.error ?? "\u672A\u8FDE\u63A5"}`);
          return text(messagesText(result.status, result.limit ?? 20));
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1F4DC} \u8BFB\u53D6\u8C46\u5305\u5BF9\u8BDD" }),
      async execute(args, exec) {
        const input = args;
        const limit = Math.max(1, Math.min(input.limit ?? 20, 200));
        const denied = await localDenied(policy, exec);
        if (denied !== void 0) return { ok: false, error: denied, count: 0, messages: [] };
        if (!bridge.connected) {
          const attached = await bridge.attach();
          if (!attached.connected) return { ok: false, error: attached.lastError, count: 0, messages: [] };
        }
        const status = await bridge.refresh();
        return {
          ok: true,
          count: status.messages.length,
          messages: status.messages.slice(-limit),
          status,
          limit
        };
      }
    }),
    defineTool({
      name: "doubao_send",
      description: "\u628A\u4E00\u6761\u6D88\u606F\u53D1\u5230\u8C46\u5305\u5F53\u524D\u5BF9\u8BDD\u9875\uFF0C\u5E76\u7B49\u5F85\u8C46\u5305\u56DE\u590D\u3002\u4F1A\u771F\u5B9E\u64CD\u4F5C\u8C46\u5305\u7A97\u53E3\uFF1A\u53D1\u9001\u524D\u786E\u8BA4\u5185\u5BB9\uFF0C\u907F\u514D\u8BEF\u53D1\u3002",
      parameters: {
        text: { type: "string", description: "\u8981\u53D1\u9001\u5230\u8C46\u5305\u7684\u5B8C\u6574\u6587\u672C", required: true },
        wait: { type: "boolean", description: "\u662F\u5426\u7B49\u5F85\u56DE\u590D\uFF0C\u9ED8\u8BA4 true" },
        timeoutMs: { type: "number", description: "\u7B49\u5F85\u56DE\u590D\u8D85\u65F6\uFF08\u6BEB\u79D2\uFF09\uFF0C\u9ED8\u8BA4 120000" },
        files: { type: "array", items: { type: "string" }, description: "\u53EF\u9009\u7684\u672C\u673A\u7EDD\u5BF9\u8DEF\u5F84\u9644\u4EF6\uFF0C\u53D1\u9001\u524D\u5148\u4E0A\u4F20\u5230\u8C46\u5305" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            sent: { type: "boolean" },
            reply: { type: "string" },
            waitedMs: { type: "number" },
            error: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.sent !== true) return text(`\u53D1\u9001\u5931\u8D25\uFF1A${result.error ?? "\u672A\u77E5\u9519\u8BEF"}`);
          const lines = [`\u5DF2\u53D1\u9001\u5230\u8C46\u5305\uFF0C\u7B49\u5F85 ${String(Math.round((result.waitedMs ?? 0) / 1e3))} \u79D2\u3002`];
          if (result.reply !== void 0 && result.reply !== "") lines.push("", "\u8C46\u5305\u56DE\u590D\uFF1A", result.reply);
          if (result.ok !== true && result.error !== void 0) lines.push("", `\u6CE8\u610F\uFF1A${result.error}`);
          return text(lines.join("\n"));
        }
      },
      presentCall: (args) => {
        const input = args;
        const preview = (input.text ?? "").slice(0, 60);
        return { card: "generic", title: `\u{1F4E8} \u53D1\u9001\u5230\u8C46\u5305${preview === "" ? "" : `\uFF1A${preview}`}` };
      },
      async execute(args, exec) {
        const input = args;
        const content = (input.text ?? "").trim();
        if (content === "") return { ok: false, sent: false, reply: "", waitedMs: 0, error: "text \u4E3A\u7A7A" };
        const denied = await localDenied(policy, exec);
        if (denied !== void 0) return { ok: false, sent: false, reply: "", waitedMs: 0, error: denied };
        if (Array.isArray(input.files) && input.files.length > 0) {
          const uploaded = await bridge.uploadFiles(input.files);
          if (!uploaded.ok) {
            return { ok: false, sent: false, reply: "", waitedMs: 0, error: `\u9644\u4EF6\u4E0A\u4F20\u5931\u8D25\uFF1A${uploaded.error ?? "\u672A\u77E5\u9519\u8BEF"}` };
          }
        }
        return await bridge.send(content, { wait: input.wait, timeoutMs: input.timeoutMs });
      }
    }),
    defineTool({
      name: "doubao_cloud_status",
      description: "\u67E5\u770B\u8C46\u5305\u5DE5\u4F5C\u5F53\u524D\u8FD0\u884C\u73AF\u5883\uFF1A\u672C\u5730\u7535\u8111\u3001\u4E91\u7535\u8111\uFF0C\u6216\u65E0\u6CD5\u8BC6\u522B\u3002\u53EA\u8BFB\uFF0C\u4E0D\u4F1A\u5207\u6362\u3002",
      parameters: {},
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            mode: { type: "string" },
            runtimeText: { type: "string" },
            inputReady: { type: "boolean" },
            error: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.ok !== true) return text(`\u8BFB\u53D6\u4E91\u7535\u8111\u72B6\u6001\u5931\u8D25\uFF1A${result.error ?? "\u672A\u77E5\u9519\u8BEF"}`);
          const mode = result.mode === "cloud" ? "\u4E91\u7535\u8111" : result.mode === "local" ? "\u672C\u5730\u7535\u8111" : "\u672A\u8BC6\u522B";
          return text([
            `\u8FD0\u884C\u73AF\u5883\uFF1A${mode}${result.runtimeText === void 0 ? "" : `\uFF08${result.runtimeText}\uFF09`}`,
            `\u8F93\u5165\u6846\uFF1A${result.inputReady === true ? "\u53EF\u7528" : "\u672A\u627E\u5230"}`,
            `\u9875\u9762\uFF1A${result.title ?? ""} ${result.url ?? ""}`
          ].join("\n"));
        }
      },
      presentCall: () => ({ card: "generic", title: "\u2601\uFE0F \u67E5\u770B\u8C46\u5305\u8FD0\u884C\u73AF\u5883" }),
      async execute() {
        return await bridge.cloudStatus();
      }
    }),
    defineTool({
      name: "doubao_cloud_task",
      description: "\u628A\u8C46\u5305\u5DE5\u4F5C\u5207\u5230\u201C\u5DE5\u4F5C\u4EFB\u52A1 \u2192 \u4E91\u7535\u8111\u201D\uFF0C\u53D1\u9001\u4E00\u4E2A\u5B8C\u6574\u7684\u4E91\u7AEF\u4EFB\u52A1\u5E76\u7B49\u5F85\u56DE\u590D\u3002\u9002\u5408\u8C46\u5305\u4E91\u7535\u8111\u6C99\u7BB1\uFF1B\u4E0D\u80FD\u8BFB DSH \u672C\u5730\u5DE5\u4F5C\u533A\uFF0C\u4F9D\u8D56\u672C\u673A\u6587\u4EF6\u65F6\u5148\u7528 files \u4E0A\u4F20\u3002",
      parameters: {
        text: { type: "string", description: "\u5B8C\u6574\u3001\u81EA\u5305\u542B\u7684\u4E91\u7535\u8111\u4EFB\u52A1\u63CF\u8FF0", required: true },
        files: { type: "array", items: { type: "string" }, description: "\u53EF\u9009\u7684\u672C\u673A\u7EDD\u5BF9\u8DEF\u5F84\u9644\u4EF6\uFF0C\u53D1\u9001\u524D\u5148\u4E0A\u4F20" },
        wait: { type: "boolean", description: "\u662F\u5426\u7B49\u5F85\u56DE\u590D\uFF0C\u9ED8\u8BA4 true" },
        timeoutMs: { type: "number", description: "\u7B49\u5F85\u56DE\u590D\u8D85\u65F6\uFF08\u6BEB\u79D2\uFF09\uFF0C\u9ED8\u8BA4 120000" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            mode: { type: "string" },
            sent: { type: "boolean" },
            reply: { type: "string" },
            error: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.sent !== true) return text(`\u4E91\u7535\u8111\u4EFB\u52A1\u53D1\u9001\u5931\u8D25\uFF1A${result.error ?? "\u672A\u77E5\u9519\u8BEF"}`);
          const lines = [
            `\u8FD0\u884C\u73AF\u5883\uFF1A${result.mode === "cloud" ? "\u4E91\u7535\u8111" : result.mode ?? "\u672A\u77E5"}`,
            `\u5DF2\u53D1\u9001\uFF0C\u7B49\u5F85 ${String(Math.round((result.waitedMs ?? 0) / 1e3))} \u79D2\u3002`
          ];
          if (result.upload !== void 0 && result.upload !== "") lines.push(result.upload);
          if (result.reply !== void 0 && result.reply !== "") lines.push("", "\u8C46\u5305\u56DE\u590D\uFF1A", result.reply);
          if (result.ok !== true && result.error !== void 0) lines.push("", `\u6CE8\u610F\uFF1A${result.error}`);
          return text(lines.join("\n"));
        }
      },
      presentCall: (args) => {
        const input = args;
        const preview = (input.text ?? "").slice(0, 50);
        return { card: "generic", title: `\u2601\uFE0F \u8C46\u5305\u4E91\u7535\u8111${preview === "" ? "" : `\uFF1A${preview}`}` };
      },
      async execute(args) {
        const input = args;
        const content = (input.text ?? "").trim();
        if (content === "") return { ok: false, mode: "unknown", sent: false, reply: "", waitedMs: 0, error: "text \u4E3A\u7A7A" };
        const status = await bridge.ensureCloudRuntime();
        if (status.ok !== true || status.mode !== "cloud") {
          return {
            ok: false,
            mode: status.mode,
            sent: false,
            reply: "",
            waitedMs: 0,
            error: status.error ?? "\u6CA1\u6709\u627E\u5230\u4E91\u7535\u8111\u5165\u53E3"
          };
        }
        let upload = "";
        if (Array.isArray(input.files) && input.files.length > 0) {
          const uploaded = await bridge.uploadFiles(input.files);
          if (!uploaded.ok) {
            return { ok: false, mode: status.mode, sent: false, reply: "", waitedMs: 0, error: `\u9644\u4EF6\u4E0A\u4F20\u5931\u8D25\uFF1A${uploaded.error ?? "\u672A\u77E5\u9519\u8BEF"}` };
          }
          upload = `\u5DF2\u4E0A\u4F20 ${String(uploaded.count)} \u4E2A\u9644\u4EF6\u3002`;
        }
        const result = await bridge.send(content, { wait: input.wait, timeoutMs: input.timeoutMs });
        return { ...result, mode: status.mode, upload };
      }
    }),
    defineTool({
      name: "doubao_desktop_policy",
      description: "\u67E5\u770B\u6216\u8BBE\u7F6E\u5F53\u524D workspace \u7684\u684C\u9762\u6743\u9650\uFF1Aall=\u5141\u8BB8\u672C\u673A\u684C\u9762+\u4E91\u7535\u8111\uFF0Ccloud-only=\u53EA\u5141\u8BB8\u4E91\u7535\u8111\u3002\u8BBE\u7F6E\u4F1A\u5199\u5165 <workspace>/.dsh/doubao-bridge.json\u3002",
      parameters: {
        mode: { type: "string", enum: ["all", "cloud-only"], description: "\u7559\u7A7A\u53EA\u8BFB\uFF1B\u4F20 all \u6216 cloud-only \u5199\u5165\u5F53\u524D workspace \u914D\u7F6E" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            mode: { type: "string" },
            source: { type: "string" },
            workspacePath: { type: "string" },
            file: { type: "string" },
            error: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.ok !== true) return text(`\u684C\u9762\u6743\u9650\u64CD\u4F5C\u5931\u8D25\uFF1A${result.error ?? "\u672A\u77E5\u9519\u8BEF"}`);
          return text(policyText({
            mode: result.mode ?? "all",
            source: result.source ?? "global",
            ...result.workspacePath === void 0 ? {} : { workspacePath: result.workspacePath },
            ...result.file === void 0 ? {} : { file: result.file }
          }));
        }
      },
      presentCall: (args) => {
        const input = args;
        return { card: "generic", title: input.mode === void 0 ? "\u{1F5A5}\uFE0F \u67E5\u770B\u684C\u9762\u6743\u9650" : `\u{1F5A5}\uFE0F \u684C\u9762\u6743\u9650 \u2192 ${input.mode}` };
      },
      async execute(args, exec) {
        const input = args;
        try {
          if (input.mode === void 0) {
            return { ok: true, ...await policy.resolve(exec.agent, exec.signal) };
          }
          if (!isDesktopMode(input.mode)) return { ok: false, error: "mode \u53EA\u80FD\u662F all \u6216 cloud-only" };
          return { ok: true, ...await policy.set(exec.agent, input.mode, exec.signal) };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      }
    }),
    defineTool({
      name: "doubao_doctor",
      description: "\u8BCA\u65AD\u8C46\u5305\u6865\uFF1A\u5217\u51FA\u8C46\u5305\u8FDB\u7A0B\u3001\u5B89\u88C5\u8DEF\u5F84\u3001CDP \u7AEF\u53E3\u662F\u5426\u53EF\u7528\u3001\u7AEF\u53E3\u4E0A\u7684\u9875\u9762 target\uFF0C\u5E76\u7ED9\u51FA\u4E0B\u4E00\u6B65\u5EFA\u8BAE\u3002\u4E0D\u4F1A\u6740\u8FDB\u7A0B\u3002",
      parameters: {
        port: { type: "number", description: "\u8981\u68C0\u67E5\u7684 CDP \u7AEF\u53E3\uFF0C\u9ED8\u8BA4\u7528\u63D2\u4EF6\u914D\u7F6E" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            os: { type: "string" },
            portOpen: { type: "boolean" },
            hint: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          return text([
            `\u7CFB\u7EDF\uFF1A${result.os ?? ""}`,
            `\u8FDB\u7A0B\uFF1A${(result.processes ?? []).map((item) => `${item.name}(${String(item.pid)})`).join(", ") || "\u672A\u53D1\u73B0"}`,
            `\u5B89\u88C5\uFF1A${result.exePath === "" ? "\u672A\u627E\u5230" : result.exePath ?? "\u672A\u627E\u5230"}`,
            `\u7AEF\u53E3\uFF1A${result.portOpen === true ? "\u5F00\u653E" : "\u672A\u5F00\u653E"}`,
            `\u9875\u9762\uFF1A${(result.targets ?? []).map((target) => `${target.title} ${target.url}`).join(" | ") || "\u65E0"}`,
            `\u5EFA\u8BAE\uFF1A${result.hint ?? ""}`
          ].join("\n"));
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1FA7A} \u8BCA\u65AD\u8C46\u5305\u6865" }),
      async execute(args, exec) {
        const input = args;
        const port = input.port ?? bridge.status.port ?? 9333;
        const denied = await localDenied(policy, exec);
        if (denied !== void 0) return { os: "", portOpen: false, hint: denied };
        return await doctor(port);
      }
    })
  ];
}

// src/skill.ts
import { readFileSync as readFileSync2 } from "fs";
import { fileURLToPath } from "url";
var FALLBACK = {
  name: "doubao-cloud-computer",
  description: "\u5728\u8C46\u5305\u4E91\u7535\u8111\u6267\u884C\u81EA\u5305\u542B\u4EFB\u52A1",
  whenToUse: "\u7528\u6237\u63D0\u5230\u8C46\u5305\u4E91\u7535\u8111\u6216\u4E91\u7AEF\u6C99\u7BB1\u65F6\u4F7F\u7528\u3002",
  content: "\u8C03\u7528 doubao_cloud_task \u5DE5\u5177\uFF0C\u628A\u8FD0\u884C\u73AF\u5883\u5207\u5230\u8C46\u5305\u5DE5\u4F5C\u7684\u4E91\u7535\u8111\u5E76\u53D1\u9001\u4EFB\u52A1\u3002",
  protocol: "dsh-skill/1",
  version: 1,
  trigger: "\u4E91\u7535\u8111"
};
function readJson(path) {
  try {
    const value = JSON.parse(readFileSync2(path, "utf8"));
    return value !== null && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}
function readFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (match === null) return { meta: /* @__PURE__ */ new Map(), content: raw.trim() };
  const meta = /* @__PURE__ */ new Map();
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (pair !== null) meta.set(pair[1] ?? "", (pair[2] ?? "").trim().replace(/^["']|["']$/g, ""));
  }
  return { meta, content: (match[2] ?? "").trim() };
}
function asString(value, fallback) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : fallback;
}
function asVersion(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}
function loadBundledSkill() {
  try {
    const base = new URL("../skills/doubao-cloud-computer/", import.meta.url);
    const raw = readFileSync2(fileURLToPath(new URL("SKILL.md", base)), "utf8");
    const { meta, content } = readFrontmatter(raw);
    const protocol = readJson(new URL("protocol.json", base));
    return {
      name: asString(protocol["name"], meta.get("name") ?? FALLBACK.name),
      description: asString(protocol["description"], meta.get("description") ?? FALLBACK.description),
      whenToUse: asString(protocol["whenToUse"], meta.get("whenToUse") ?? FALLBACK.whenToUse),
      content,
      protocol: asString(protocol["protocol"], meta.get("protocol") ?? FALLBACK.protocol),
      version: asVersion(protocol["version"], FALLBACK.version),
      trigger: asString(protocol["trigger"], meta.get("trigger") ?? FALLBACK.trigger)
    };
  } catch {
    return FALLBACK;
  }
}

// src/ui.ts
import crypto from "crypto";
var POLICY_UI_PATH = "/_dsh-doubao-bridge";
var JSON_LIMIT = 64 * 1024;
var TOKEN_HEADER = "x-dsh-doubao-bridge-token";
function sendJson(res, status, value) {
  const body = `${JSON.stringify(value)}
`;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(body);
}
function sendText(res, status, text2) {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": String(Buffer.byteLength(text2)),
    "cache-control": "no-store"
  });
  res.end(text2);
}
function sameToken(left, right) {
  if (typeof left !== "string" || left.length !== right.length) return false;
  return crypto.timingSafeEqual(Buffer.from(left), Buffer.from(right));
}
function authorized(req, url, token) {
  const header = req.headers[TOKEN_HEADER];
  const provided = Array.isArray(header) ? header[0] : header ?? url.searchParams.get("t") ?? "";
  return sameToken(provided, token);
}
function readJson2(req) {
  return new Promise((resolve2, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      if (!Buffer.isBuffer(chunk)) return;
      size += chunk.length;
      if (size > JSON_LIMIT) {
        req.destroy();
        reject(Object.assign(new Error("payload too large"), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text2 = Buffer.concat(chunks).toString("utf8");
        const value = text2 === "" ? {} : JSON.parse(text2);
        resolve2(value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
      } catch {
        reject(Object.assign(new Error("invalid json"), { status: 400 }));
      }
    });
    req.on("error", (error) => reject(error));
  });
}
function workspaceList(ctx, globalMode) {
  const registry = ctx.get?.("workspaceRegistry") ?? ctx.workspaceRegistry;
  const list = typeof registry?.list === "function" ? registry.list() : [];
  return {
    globalMode,
    workspaces: list.map((workspace) => {
      const path = typeof workspace.path === "string" ? workspace.path : "";
      const policy = readWorkspacePolicy(path, globalMode);
      return {
        workspaceId: String(workspace.id ?? path),
        title: String(workspace.title ?? path),
        path,
        mode: policy.mode,
        source: policy.source,
        file: policy.file ?? ""
      };
    })
  };
}
function installDesktopPolicyUi(ctx, globalMode, log) {
  const web = ctx.get?.("webServer") ?? ctx.webServer;
  if (web === void 0 || typeof web.register !== "function") return;
  const token = crypto.randomBytes(16).toString("hex");
  const handler = async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (!url.pathname.startsWith(POLICY_UI_PATH)) {
        sendText(res, 404, "not found");
        return;
      }
      if (!authorized(req, url, token)) {
        sendJson(res, 403, { error: "forbidden" });
        return;
      }
      const rest = url.pathname.slice(POLICY_UI_PATH.length) || "/";
      if (rest === "/state" && (req.method === "GET" || req.method === "HEAD")) {
        sendJson(res, 200, workspaceList(ctx, globalMode));
        return;
      }
      if (rest === "/mode" && req.method === "POST") {
        const body = await readJson2(req);
        const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : "";
        const mode = body.mode;
        if (!isDesktopMode(mode)) {
          sendJson(res, 400, { error: "mode \u53EA\u80FD\u662F all \u6216 cloud-only" });
          return;
        }
        const registry = ctx.get?.("workspaceRegistry") ?? ctx.workspaceRegistry;
        const list = typeof registry?.list === "function" ? registry.list() : [];
        const target = list.find((workspace) => String(workspace.id ?? workspace.path) === workspaceId);
        if (target === void 0 || typeof target.path !== "string") {
          sendJson(res, 404, { error: "workspace \u4E0D\u5B58\u5728" });
          return;
        }
        writeWorkspacePolicy(target.path, mode);
        sendJson(res, 200, { ok: true, ...workspaceList(ctx, globalMode) });
        return;
      }
      sendJson(res, 404, { error: "not found" });
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = Number(error?.status) || 500;
      sendJson(res, status, { error: error instanceof Error ? error.message : "server error" });
    }
  };
  ctx.effect(() => web.register({ kind: "prefix", path: POLICY_UI_PATH, handler }));
  ctx.on("webserver/index-inject", (rows) => {
    if (!Array.isArray(rows)) return;
    const boot = `window.__DSH_DOUBAO_BRIDGE__ = ${JSON.stringify({ base: POLICY_UI_PATH, token })};`;
    rows.push({ kind: "script", placement: "body", text: boot });
  });
  log(`[doubao-bridge] \u684C\u9762\u6743\u9650\u8BBE\u7F6E\u9875\u5DF2\u6302\u8F7D\uFF1A${POLICY_UI_PATH}`);
}

// src/index.ts
var name = "doubao-bridge";
var inject = ["tools", "llm", "skills"];
function apply(ctx, config) {
  if (!config.enabled) {
    console.log("[doubao-bridge] \u672A\u542F\u7528\uFF1Aenabled=false");
    return;
  }
  const log = config.debug ? (message) => {
    console.log(message);
  } : () => {
  };
  const bridge = new DoubaoBridge(config, log);
  const attachments = ctx.get("attachments");
  const fs = ctx.get("fs");
  const resolveImagePath = (ref) => {
    try {
      const host = attachments?.imageHostPath(ref);
      if (host === void 0) return void 0;
      return fs?.processPathFromHostPath?.(host) ?? host;
    } catch {
      return void 0;
    }
  };
  const bundled = loadBundledSkill();
  ctx.llm.registerAdapter(["doubao"], new DoubaoAdapter(bridge, {
    resolveImagePath,
    log,
    skillHints: { [bundled.name]: bundled.trigger }
  }));
  const policy = createDesktopPolicy({
    globalMode: config.desktopMode,
    workingDirectory: ctx.get("workingDirectory"),
    workspaceRegistry: ctx.get("workspaceRegistry")
  });
  ctx.inject(["webServer"], (webCtx) => {
    installDesktopPolicyUi(webCtx, config.desktopMode, log);
  });
  for (const tool of createTools(bridge, policy)) {
    ctx.tools.register(tool);
  }
  ctx.skills.register({
    name: bundled.name,
    description: bundled.description,
    whenToUse: bundled.whenToUse,
    source: "bundled",
    content: bundled.content,
    metadata: {
      protocol: bundled.protocol,
      version: bundled.version,
      trigger: bundled.trigger
    }
  });
  const poll = setInterval(() => {
    if (!bridge.connected) return;
    void bridge.refresh().catch(() => {
    });
  }, config.pollMs);
  poll.unref?.();
  ctx.effect(() => () => {
    clearInterval(poll);
  }, "doubao-bridge: poll");
  let retry;
  if (config.autoAttach) {
    void bridge.attach().then((status) => {
      if (!status.connected) log(`[doubao-bridge] \u81EA\u52A8\u8FDE\u63A5\u5931\u8D25\uFF1A${status.lastError}`);
    });
    retry = setInterval(() => {
      if (!bridge.connected) void bridge.attach();
    }, 15e3);
    retry.unref?.();
  }
  ctx.effect(() => () => {
    if (retry !== void 0) clearInterval(retry);
  }, "doubao-bridge: retry");
  ctx.effect(() => () => {
    void bridge.detach();
  }, "doubao-bridge: detach");
  console.log(`[doubao-bridge] \u5DF2\u6CE8\u518C\u6A21\u578B\u5206\u652F\uFF1Adoubao / \u672C\u673A\u8C46\u5305\uFF08CDP \u7AEF\u53E3 ${String(config.cdpPort)}\uFF0C\u81EA\u52A8\u8FDE\u63A5=${config.autoAttach ? "\u5F00" : "\u5173"}\uFF09`);
}
export {
  Config,
  DESKTOP_POLICY_FILE,
  DoubaoAdapter,
  DoubaoBridge,
  POLICY_UI_PATH,
  apply,
  createDesktopPolicy,
  createTools,
  inject,
  isDesktopMode,
  name,
  readWorkspacePolicy,
  writeWorkspacePolicy
};
//# sourceMappingURL=index.js.map