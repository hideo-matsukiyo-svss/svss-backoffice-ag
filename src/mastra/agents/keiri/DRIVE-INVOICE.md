# Drive原本から受領請求書を記帳する（明示実行）
既存のGmail・立替ジョブには接続しない。Drive原本は読み取り専用。既存の請求書保存は継続する。
この入口と既存の自動記帳で同一請求書を並行処理しない。初回の本番対象1件と利用期間は経理担当が別途承認する。
設定: GOOGLE_DRIVE_ACCESS_TOKEN（読み取り）、KEIRI_VENDOR_INVOICE_FOLDER_ID（当月格納先）、MF_OFFICE_CODE。記帳時のみMF_API_KEYを使う。
1. リポジトリ直下で node_modules/.bin/tsx src/mastra/agents/keiri/runners/drive-vendor-invoice.ts inspect FILE_ID。出力はPDFの読取候補で、計上日や税区分の確定値ではない。
2. 原本を見て取引先と金額を照合し、計上日・借方／貸方・補助科目・税区分・適格区分を確認。承認案JSONは inspect 出力の officeCode, folderId, fileId, sha256 と draft を含める。draft は transactionDate, remark（取引先と請求番号も記載）, debit, credit。各側は accountId, taxId, amount, invoiceKind と必要に応じて subAccountId。値はMFマスターのIDを使う。混合税率・複合仕訳・読めないPDFは自動計上の対象外。
3. 同じ入口の plan CHOICE_JSON を実行し内容と原本を確認。planはMFに書き込まない。承認後にのみ commit CHOICE_JSON 承認コード（planのapproval）を実行。コードは承認済み内容に結び付けるためのもので、承認者の権限は実行環境側で管理。
4. 前後31日に同額の手動／AI-OCR候補がある場合は停止し、MF上で経理担当が照合。既存仕訳への自動付け替えは行わない。登録し直さない。
5. 台帳とロックは .data/drive-vendor-invoice/。明示的な拒否の後は同じ仕訳IDに添付を再試行できる。通信断など結果不明なら再送せずMF上で確認。ロックや台帳は確認前に削除しない。
6. 仕訳の内容と証憑IDをAPIで読み戻して完了。初回の本番検証ではその仕訳から原本を開いて一致を確認。承認案や実データを公開リポジトリに入れない。
