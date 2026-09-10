// Mastra インスタンス。部門AGのワークフロー／ツールをここに登録する。
// Communicator は判断を持たず、tick からワークフローを起動する。

import { Mastra } from '@mastra/core';
import { invoiceFollowWorkflow, reinstructWorkflow } from './agents/keiri/index.js';
import { cloudsignDetectTool } from './agents/houmu/index.js';

export const mastra = new Mastra({
  workflows: { invoiceFollowWorkflow, reinstructWorkflow },
  tools: { cloudsignDetectTool },
});
