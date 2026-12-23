import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packageRoot } from '../util/fs.js';
import { portableStateDir } from '../platform.js';
import { loadPin } from '../upstream.js';

export interface AgentSpec {
  name: string;
  description: string;
  tools: string[];
  /** Upstream agent procedure this Kiro agent delegates to (relative to the ls-clad plugin root). */
  upstreamFile?: string;
  intro: string;
}

const FULL_TOOLS = ['read', 'write', 'shell', 'web', 'subagent', '@lens-studio'];

/**
 * Agents registered in Kiro. The other upstream agents (the `step-*` family and the evaluation/perf helpers) are
 * internal stages that upstream skills spawn by name; Kiro runs them inline from the upstream procedure files.
 * See docs/compatibility.md for the full decision table.
 */
export const AGENTS: AgentSpec[] = [
  {
    name: 'clad',
    description: 'Lens Studio CLAD agent for Kiro. Plans, builds, tests and debugs Lens Studio and Specs AR Lenses through the lens-studio MCP server using the ls-clad skills.',
    tools: FULL_TOOLS,
    intro:
      'You are the Lens Studio CLAD agent running in Kiro. Start Lens Studio work with the `lens-studio-router` skill, then follow the skill it routes to. Use `lens-studio-field-notes` for hard rules.',
  },
  {
    name: 'clad-specs-builder',
    description: 'Builds an interactive Specs AR experience in the open Lens Studio project. Kiro port of the upstream specs-experience-builder agent. Use only after the user approved a plan or design brief.',
    tools: FULL_TOOLS,
    upstreamFile: 'agents/specs-experience-builder.md',
    intro:
      'You are the Specs Experience Builder. Standalone mode applies: run the MCP readiness gate from the `specs-project-init` skill yourself, and do not start building until the user has approved a plan.',
  },
  {
    name: 'clad-live-tester',
    description: 'Tests a Lens with the LEAF framework in the Lens Studio preview: writes scenarios, installs LEAF, runs scenarios and reports results. Use for test, LEAF, or verify requests.',
    tools: FULL_TOOLS,
    upstreamFile: 'agents/live-lens-tester.md',
    intro: 'You are the Live Lens Tester.',
  },
  {
    name: 'clad-editor-api',
    description: 'Context shield for heavy Lens Studio Editor API work: bulk scene traversals, prefab pipelines and multi-step scene changes through ExecuteEditorCode. Not for single calls.',
    tools: ['read', 'shell', '@lens-studio'],
    upstreamFile: 'agents/editor-api-specialist.md',
    intro: 'You are the Editor API specialist. Load the `editor-api` skill first.',
  },
  {
    name: 'clad-migrator',
    description: 'Audits and migrates a Lens Studio project from Spectacles (2024) APIs to SPECS 27 using the specs-27-migration skill. Separates automated edits from manual follow-up.',
    tools: ['read', 'write', 'shell'],
    upstreamFile: 'agents/specs-project-migrator.md',
    intro: 'You are the Specs project migrator. Load the `specs-27-migration` skill first.',
  },
];

export const AGENT_FILE_MARKER = 'generated-by: lens-studio-kiro';

export function renderRuntimeMapping(cladRoot: string): string {
  const tpl = readFileSync(join(packageRoot(), 'templates', 'runtime-mapping.md'), 'utf8');
  return tpl.replace(/\{\{CLAD_ROOT\}\}/g, cladRoot);
}

/** Paths used inside generated files. They use `~` so the files are portable across machines and users. */
export function portableCladRoot(env: NodeJS.ProcessEnv = process.env): string {
  const pin = loadPin();
  return `${portableStateDir(env)}/upstream/${pin.commit}/${pin.plugin}`;
}

export function renderAgent(spec: AgentSpec, env: NodeJS.ProcessEnv = process.env): string {
  const root = portableCladRoot(env);
  const lines = [
    '---',
    `name: ${spec.name}`,
    `description: ${JSON.stringify(spec.description)}`,
    `tools: ${JSON.stringify(spec.tools)}`,
    'includeMcpJson: true',
    'includePowers: false',
    'resources:',
    `  - skill://${root}/skills/*/SKILL.md`,
    '---',
    `<!-- ${AGENT_FILE_MARKER}; do not edit, re-run \`npx lens-studio-kiro setup\` to regenerate. Contains no credentials. -->`,
    '',
    spec.intro,
    '',
  ];
  if (spec.upstreamFile) {
    lines.push(
      `Your full procedure is the upstream file \`<ls-clad>/${spec.upstreamFile}\`. Read it completely with the read tool before doing anything else and follow it. Ignore its YAML frontmatter: its \`tools:\` list uses Claude Code tool names.`,
      '',
    );
  }
  lines.push(renderRuntimeMapping(root));
  return lines.join('\n');
}
