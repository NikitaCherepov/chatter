import { decodeSkill, ignoredSkillPath, validSkillPath } from './skill-package';
import { readBoundedResponse } from './local-mcp-runtime';

type FileNode = { path: string; mode: string; type: string; size: number };

// Public github.com links only. Resolve the branch once so every file, including
// the instructions shown for review, belongs to the same commit.
export async function importGithubSkill(input: string) {
  const match = /^https:\/\/github\.com\/([\w-]+\/[\w.-]+)(?:\/tree\/([\w.-]+)(?:\/([^?#]*))?)?\/?$/.exec(input);
  if (!match) throw Error('skill_invalid');
  const [, repo, ref = 'HEAD'] = match;
  const folder = decodeURIComponent(match[3] || '').replace(/\/$/, '');
  if (folder && !validSkillPath(folder)) throw Error('skill_invalid');
  const prefix = folder ? folder + '/' : '';
  const api = 'https://api.github.com/repos/' + repo;
  const signal = AbortSignal.timeout(45000);
  async function get(url: string, limit: number) {
    const response = await fetch(url, { signal, redirect: 'error' });
    if (!response.ok || !response.body) throw Error('skill_github');
    return readBoundedResponse(response, limit);
  }
  const { sha } = JSON.parse((await get(api + '/commits/' + ref, 4_000_000)).toString());
  if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('skill_github');
  const { tree, truncated } = JSON.parse((await get(api + '/git/trees/' + sha + '?recursive=1', 6_000_000)).toString());
  if (truncated || !Array.isArray(tree)) throw Error('skill_size');
  const nodes = (tree as FileNode[]).filter(n => n.path.startsWith(prefix) && n.type !== 'tree');
  if (nodes.length > 256 || nodes.reduce((sum, n) => sum + (n.size || 0), 0) > 8 * 1024 * 1024)
    throw Error('skill_size');
  if (!nodes.some(n => n.path === prefix + 'SKILL.md')) throw Error('skill_missing');

  const entries = new Map<string, Uint8Array>();
  let skipped = 0;
  for (let i = 0; i < nodes.length; i += 4) {
    await Promise.all(nodes.slice(i, i + 4).map(async node => {
      const file = node.path.slice(prefix.length);
      if (!validSkillPath(file)) throw Error('skill_invalid');
      if (!/^100(644|755)$/.test(node.mode) || file.split('/').some(s => ignoredSkillPath.test(s)) || node.size > 1024 * 1024) {
        skipped++;
        return;
      }
      const url = 'https://raw.githubusercontent.com/' + repo + '/' + sha + '/' + node.path.split('/').map(encodeURIComponent).join('/');
      const bytes = await get(url, node.size);
      if (bytes.length !== node.size) throw Error('skill_github');
      entries.set(file, bytes);
    }));
  }
  const pkg = await decodeSkill(entries, (folder || repo).split('/').pop()!, skipped);
  return { pkg, source: 'https://github.com/' + repo + '/tree/' + sha + '/' + folder };
}
