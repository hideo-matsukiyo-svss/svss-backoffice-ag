// Slack の自由文を、仕訳の修正指示に読み替える。決めるのは「何をどう直したいか」だけで、
// 科目名が MF にあるか・登録してよいかの判断はコードが持つ。

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod/v4';
import { env } from '../../../../shared/env.js';
import type { Master } from './master.js';

const DEFAULT_MODEL = 'claude-opus-5-5';

export const ChangeSchema = z.object({
  target: z.string(),
  account: z.string().nullable(),
  sub_account: z.string().nullable(),
  tax: z.string().nullable(),
  invoice: z.enum(['適格', '非適格', '対象外']).nullable(),
  remark: z.string().nullable(),
  then: z.enum(['登録', '保留', 'なし']),
  remember: z.boolean(),
});

export const InterpretationSchema = z.object({
  kind: z.enum(['指示', '確認', '取消', '不明']),
  changes: z.array(ChangeSchema),
  question: z.string().nullable(),
});

export type Change = z.infer<typeof ChangeSchema>;
export type Interpretation = z.infer<typeof InterpretationSchema>;

export type TalkTarget = { label: string; summary: string };

export type Interpreter = (args: { targets: TalkTarget[]; message: string }) => Promise<Interpretation>;

function systemPrompt(master: Master): string {
  return [
    'あなたは経理担当者のSlackの返信を、仕訳の修正指示に読み替えます。',
    'スレッドには番号付きの明細があります。数字だけの番号は登録前の明細、A付きは確認なしで登録済みの明細、R付きは承認後に登録済みの明細です。',
    '返信が指している明細ごとに changes を1件作ります。「全部」なら該当する番号をすべて並べます。',
    '勘定科目・補助科目・税区分は、下の一覧にある名前をそのまま書きます。言い換えや略称（課仕10% など）は一覧の正式名に直します。一覧に無いものは推測で埋めず、言われたとおりに書きます。',
    '言及されていない項目は null にします。インボイス区分は「適格」「非適格」「対象外」のどれかで、言及が無ければ null です。',
    'then は、登録・反映まで頼まれていれば「登録」、保留なら「保留」、直すだけなら「なし」です。',
    '「今後も」「次からも」「いつも」のように以後も同じ扱いを求めていれば remember を true にします。',
    'kind は、修正や登録の依頼なら「指示」、直前の確認への同意（はい、OK、それで）なら「確認」、取りやめなら「取消」、仕訳と関係ない・読み取れないなら「不明」です。',
    '読み取れないときや、どの番号か決められないときは、question に短い聞き返しを書きます。',
    '',
    '勘定科目（科目名：補助科目）',
    ...master.accounts.map((a) => (a.subs.length ? `${a.name}：${a.subs.map((s) => s.name).join('、')}` : a.name)),
    '',
    '税区分',
    master.taxes.map((t) => t.name).join('、'),
  ].join('\n');
}

export function createInterpreter(master: Master, client: Anthropic = new Anthropic()): Interpreter {
  const system = systemPrompt(master);
  return async ({ targets, message }) => {
    const response = await client.messages.parse({
      model: env('KEIRI_TALK_MODEL') ?? DEFAULT_MODEL,
      max_tokens: 4000,
      output_config: { effort: 'low', format: zodOutputFormat(InterpretationSchema) },
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{
        role: 'user',
        content: `スレッドの明細:\n${targets.map((t) => `${t.label}. ${t.summary}`).join('\n')}\n\n返信:\n${message}`,
      }],
    });
    if (response.stop_reason === 'refusal' || !response.parsed_output) {
      return { kind: '不明', changes: [], question: '指示を読み取れませんでした。番号と、直したい科目・税区分を書いてください。' };
    }
    return response.parsed_output;
  };
}

export function talkEnabled(): boolean {
  return !!env('ANTHROPIC_API_KEY') || !!env('ANTHROPIC_AUTH_TOKEN');
}
