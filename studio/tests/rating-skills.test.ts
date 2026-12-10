import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatSkillsForPrompt, loadSkills } from '@earendil-works/pi-coding-agent';

test('Pi discovers and advertises all bundled rating skills', () => {
  const studio = fileURLToPath(new URL('../', import.meta.url));
  const skillsDir = join(studio, 'skills');
  const { skills, diagnostics } = loadSkills({
    cwd: studio,
    agentDir: studio,
    skillPaths: [skillsDir],
    includeDefaults: false,
  });
  assert.deepEqual(diagnostics, []);
  const prompt = formatSkillsForPrompt(skills);
  for (const name of ['air-rating', 'periodic-rating', 'emergency-rating']) {
    const skill = skills.find(item => item.name === name);
    assert.ok(skill, `Pi did not load ${name}`);
    assert.equal(skill.filePath, join(skillsDir, name, 'SKILL.md'));
    assert.ok(skill.description.trim().length > 0);
    assert.ok(prompt.includes(`<name>${name}</name>`), `${name} is not available in the system prompt`);
  }
});
