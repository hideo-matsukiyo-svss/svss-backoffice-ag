export type AskerRole = 'ゲスト' | 'BP' | '社員' | 'ディレクター' | '経理' | '法務';

export type KbEntry = {
  id: string;
  title: string;
  body: string;
  tags: string[];
  minRole: AskerRole;
  sensitive: boolean;
  /** 人が承認した質問文。完全一致ならタグより先に当たる。 */
  questions?: string[];
  links?: string[];
  followUp?: string;
};

export const KB: KbEntry[] = [
  {
    id: 'onb-what',
    title: 'SVSSは何をしている会社か',
    body: 'SVSSは、商談分析・Do3・AIエージェント構築などを通じて、顧客企業の知的業務を支援する会社です。詳細はオンボ／ディレクターマニュアルを参照してください。',
    tags: ['オンボ', '会社', 'svss', '何'],
    minRole: 'ゲスト',
    sensitive: false,
  },
  {
    id: 'onb-director',
    title: 'ディレクターの仕事',
    body: 'ディレクターは案件の見立てと顧客との認識合わせを担います。請求条件の確認もディレクターが一次で握ります。マニュアルは Notion のオンボ配下です。',
    tags: ['ディレクター', 'オンボ', '役割'],
    minRole: 'BP',
    sensitive: false,
  },
  {
    id: 'tool-slack',
    title: 'Slackの使い方',
    body: '社内連絡の主戦場は Slack です。バックオフィスAGのテスト通知は #svss_notification_backoffice_test です。チャンネル説明は順次 Notion に足します。',
    tags: ['slack', 'ツール', 'チャンネル'],
    minRole: 'BP',
    sensitive: false,
  },
  {
    id: 'member-ops',
    title: '稼働・メンバーの見方',
    body: '稼働者リストは Notion の社員・ビジネスパートナーDB（Silver）です。請求フォローAGもここを正とします。',
    tags: ['メンバー', '稼働', 'notion'],
    minRole: '社員',
    sensitive: false,
  },
];
