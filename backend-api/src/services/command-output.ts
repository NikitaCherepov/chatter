import { randomUUID } from 'node:crypto';
import { sendToDesktop } from '../ws-clients.js';

// Provider call IDs can repeat across chats and subagents. Only this opaque key
// travels in the shared activity log. Output goes to the executing owner alone.
export function commandOutputId(name: string) {
  return name === 'execute_pc_command' || name === 'execute_ssh_command' ? randomUUID() : undefined;
}

export type ConsoleTail = { stdout: string; stderr: string; truncated: boolean; exit_code: number | null };

export function sshOutput(userId: number, outputId: string, signal?: AbortSignal, save?: (tail: ConsoleTail) => void) {
  return (stdout: string, stderr: string, exitCode?: number | null) => {
    if (exitCode !== undefined && (stdout.length >= 3000 || stderr.length >= 1000)) {
      save?.({ stdout: stdout.slice(-49152), stderr: stderr.slice(-16384), exit_code: exitCode,
        truncated: stdout.length > 49152 || stderr.length > 16384 });
    }
    if (signal?.aborted) return;
    sendToDesktop(userId, {
      type: 'command_output', output_id: outputId,
      stdout: stdout.slice(-8192), stderr: stderr.slice(-4096),
      truncated: stdout.length > 8192 || stderr.length > 4096,
      exit_code: exitCode,
    });
  };
}
