// 要確認の通知先。P1 はテストチャンネルへ出す。
// 実メンション（SlackユーザーID）は後で足す。今は表示名のみ。

import { env } from '../../../shared/env.js';

export const REVIEW_NOTIFY = {
  slackChannelId: env('SLACK_P1_CHANNEL_ID') ?? 'C0APBUE0ZC0',
  slackChannelLabel: '#svss_notification_backoffice_test',
  mentions: ['松清', '白井'],
};
