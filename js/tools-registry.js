/**
 * Toolagen — Enabled Tools Registry
 *
 * This is the ONLY file you need to edit to enable, disable, or reorder tools
 * on a branch (e.g. promoting a tool from `dev` to `main`, or keeping an
 * experimental tool on `dev` only).
 *
 * You can also manage this file via:
 *   python3 scripts/manage-tool.py list
 *   python3 scripts/manage-tool.py enable <toolId>
 *   python3 scripts/manage-tool.py disable <toolId>
 */

import edgingTool from '../tools/edging/index.js?v=1.0.80-dev';
import bountyTool from '../tools/bounty/index.js?v=1.0.80-dev';
import giveawaysTool from '../tools/giveaways/index.js?v=1.0.80-dev';
import lootTool from '../tools/loot/index.js?v=1.0.80-dev';
import builderTool from '../tools/builder/index.js?v=1.0.80-dev';
import marketTool from '../tools/market/index.js?v=1.0.80-dev';
import optimizerTool from '../tools/optimizer/index.js?v=1.0.80-dev';
import casesTool from '../tools/cases/index.js?v=1.0.80-dev';
import pressroomTool from '../tools/pressroom/index.js?v=1.0.80-dev';

export const REGISTERED_TOOLS = [
  bountyTool,
  edgingTool,
  lootTool,
  builderTool,
  casesTool,
  optimizerTool,
  giveawaysTool,
  marketTool,
  pressroomTool,
];
