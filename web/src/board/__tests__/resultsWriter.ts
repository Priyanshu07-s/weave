import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function getMachineMetadata(): { cpu: string; node: string } {
  const cpus = os.cpus();
  const cpu = cpus[0]?.model?.trim() || 'Unknown CPU';
  return { cpu, node: process.version };
}

/**
 * Append a dated section to docs/RESULTS.md (idempotent for the same date+title
 * unless UPDATE_RESULTS=1 is set, so repeated vitest runs don't duplicate entries).
 */
export function appendDatedResultSection(sectionTitle: string, bodyLines: string[]): void {
  const resultsPath = path.resolve(process.cwd(), '..', 'docs', 'RESULTS.md');
  const dateStr = new Date().toISOString().slice(0, 10);
  const heading = `## ${sectionTitle} (${dateStr})`;
  const { cpu, node } = getMachineMetadata();

  const fullSection = [
    heading,
    `- Machine: ${cpu} | Node ${node}`,
    ...bodyLines,
  ].join('\n');

  const existing = fs.existsSync(resultsPath)
    ? fs.readFileSync(resultsPath, 'utf8')
    : '';

  if (existing.includes(heading)) {
    if (process.env.UPDATE_RESULTS !== '1') {
      return;
    }
    const escapedHeading = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`${escapedHeading}[\\s\\S]*?(?=\\n## |$)`);
    const updated = existing.replace(regex, fullSection);
    fs.writeFileSync(resultsPath, updated, 'utf8');
    return;
  }

  const separator = existing.length === 0 ? '' : existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  fs.writeFileSync(resultsPath, `${existing}${separator}${fullSection}\n`, 'utf8');
}
