import type { Section } from '../../server/db.ts';

// Kept apart from db.ts so the browser bundle never imports node:sqlite.
export const SECTION_LIST: Section[] = ['homelab', 'projects', 'game-design', 'other'];
export const SECTION_NAMES: Record<Section, string> = { homelab: 'Homelab', projects: 'Projects', 'game-design': 'Game design', other: 'Other' };
