export interface ParsedExecuteCodeResult {
  status: string | null;
  duration: string | null;
  exitCode: number | null;
  stdout: string | null;
  stderr: string | null;
  note: string | null;
}

function trimSection(text: string): string | null {
  const value = text.trim();
  return value ? value : null;
}

export function parseExecuteCodeResult(resultText?: string): ParsedExecuteCodeResult | null {
  if (!resultText) {
    return null;
  }

  const lines = resultText.split("\n");
  const metadata = new Map<string, string>();
  const notes: string[] = [];
  const sections = {
    stdout: [] as string[],
    stderr: [] as string[],
  };

  let section: keyof typeof sections | null = null;

  for (const line of lines) {
    const sectionMatch = line.match(/^--- (stdout|stderr) ---$/);
    if (sectionMatch) {
      section = sectionMatch[1] as keyof typeof sections;
      continue;
    }

    if (section) {
      sections[section].push(line);
      continue;
    }

    const metadataMatch = line.match(/^([A-Za-z ]+):\s*(.+)$/);
    if (metadataMatch) {
      metadata.set(metadataMatch[1].trim().toLowerCase(), metadataMatch[2].trim());
      continue;
    }

    if (line.trim()) {
      notes.push(line);
    }
  }

  const exitCodeText = metadata.get("exit code");
  const exitCode = exitCodeText !== undefined ? Number(exitCodeText) : null;

  return {
    status: metadata.get("status") ?? null,
    duration: metadata.get("duration") ?? null,
    exitCode: Number.isFinite(exitCode) ? exitCode : null,
    stdout: trimSection(sections.stdout.join("\n")),
    stderr: trimSection(sections.stderr.join("\n")),
    note: trimSection(notes.join("\n")),
  };
}

export function isExecuteCodeFailureResult(resultText?: string): boolean {
  const status = parseExecuteCodeResult(resultText)?.status;
  return status === "error" || status === "timeout";
}
