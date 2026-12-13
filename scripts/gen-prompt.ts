// Writes the generated system prompts to docs/ so they are reviewable in git. tests/prompt.test.ts fails when
// they are stale. Run: npm run prompt
process.env.OPENUI_TELEMETRY_DISABLED = "1";
import { writeFileSync } from "node:fs";
import { buildSystemPrompt } from "../src/rack/prompt";

writeFileSync(new URL("../docs/system-prompt.md", import.meta.url), buildSystemPrompt({ edit: false }));
writeFileSync(new URL("../docs/system-prompt-edit.md", import.meta.url), buildSystemPrompt({ edit: true }));
console.log("wrote docs/system-prompt.md and docs/system-prompt-edit.md");
