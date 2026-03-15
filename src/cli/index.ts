import { runScoutCommand } from "./commands/scout.js";
import { runAnalyzeCommand } from "./commands/analyze.js";
import { runServeCommand } from "./commands/serve.js";
import { runDoctorCommand } from "./commands/doctor.js";

async function main(): Promise<void> {
  const [, , command, ...args] = process.argv;

  switch (command) {
    case "scout":
      await runScoutCommand(args);
      return;
    case "analyze":
      await runAnalyzeCommand(args);
      return;
    case "serve":
      await runServeCommand(args);
      return;
    case "doctor":
      await runDoctorCommand(args);
      return;
    default:
      process.stdout.write(`Usage:\n  instagram-scout scout [handles...] [--accounts file] [--since YYYY-MM-DD] [--freeze-days 7]\n  instagram-scout analyze [--limit 20]\n  instagram-scout serve [--port 3847]\n  instagram-scout doctor\n`);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${JSON.stringify({ error: message }, null, 2)}\n`);
  process.exitCode = 1;
});
