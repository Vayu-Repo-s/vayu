// Writes the dashboard library's prompt options (examples, additional rules) to JSON, so Convex can send
// them without bundling the React library. Run through `npm run openui:spec`.
import { writeFileSync } from "node:fs";
import { promptOptions } from "@openuidev/dashboard-library";

const { examples, additionalRules } = promptOptions;
writeFileSync(new URL("../convex/openui/promptOptions.json", import.meta.url), JSON.stringify({ examples, additionalRules }, null, 2) + "\n");
console.log(`Wrote ${examples?.length ?? 0} examples and ${additionalRules?.length ?? 0} rules.`);
