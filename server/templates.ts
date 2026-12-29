export const TEMPLATES: Record<string, { label: string; content: string }> = {
  blank: { label: 'Blank page', content: '' },
  'game-design': {
    label: 'Game design doc',
    content: `## Pitch\n\n## Core loop\n\n## Mechanics\n\n## Player goals and progression\n\n## Story and world\n\n## Art and audio direction\n\n## Scope and milestones\n\n## Open questions\n`,
  },
  project: {
    label: 'Project brief',
    content: `## Goal\n\n## Scope\n\n## Stack\n\n## Status\n\n## Next steps\n- [ ] \n\n## Decisions\n`,
  },
  runbook: {
    label: 'Service runbook',
    content: `## What it does\n\n## Where it runs\n\n## Start and stop\n\n\`\`\`sh\n\n\`\`\`\n\n## Backup and restore\n\n## Troubleshooting\n`,
  },
};
