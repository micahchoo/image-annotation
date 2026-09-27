import { defineConfig } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';
export default defineConfig([
  { ignores: ['dist/**', 'release/**', 'node_modules/**', 'scripts/**', 'tests/**', '*.mjs'] },
  ...obsidianmd.configs.recommended,
  { languageOptions: { parserOptions: { projectService: true } } },
  // Key names are proper names in UI text: "press Enter", not "press enter".
  { rules: { 'obsidianmd/ui/sentence-case': ['warn', { brands: ['Enter', 'Esc'] }] } },
]);
