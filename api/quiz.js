export default async function handler(req, res) {
  const apiKey = (process.env.GEMINI_API_KEY || "").replace(/\s+/g, "");
  if (!apiKey) {
    return res.status(500).json({ error: "APIキーが設定されていません" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const action = body.action || "generate";
    const host = ["https", "://generativelanguage", ".googleapis", ".com/v1beta/"].join("");

    if (action === "tts") {
      const cleanScript = (body.text || "")
        .replace(/[一-龠々]+[\(（]([ぁ-んァ-ヶー]+)[\)）]/g, "$1")
        .replace(/[\(（][^\)）]*[\)）]/g, "")
        .replace(/\s*(男|男性|男子|男の人)[：:]/g, "\nMale: ")
        .replace(/\s*(女|女性|女子|女の人)[：:]/g, "\nFemale: ")
        .trim();

      const ttsPrompt = "以下の日本語能力試験（JLPT）の聴解会話を、自然な日本語のスピードとイントネーションで読み上げてください。\n\n" + cleanScript;
      const ttsModels = ["models/gemini-2.5-flash-preview-tts", "models/gemini-2.5-pro-preview-tts"];
      let lastErr = "";

      for (let i = 0; i < ttsModels.length; i++) {
        const ttsRes = await fetch(host + ttsModels[i] + ":generateContent", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: ttsPrompt }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: [
                    { speaker: "Male", voiceConfig: { prebuiltVoiceConfig: { voiceName: "Charon" } } },
                    { speaker: "Female", voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } }
                  ]
                }
              }
            }
          })
        });
        const raw = await ttsRes.text();
        let data;
        try {
          data = JSON.parse(raw);
        } catch (e) {
          lastErr = "HTTP " + ttsRes.status;
          continue;
        }
        if (data.error) {
          lastErr = data.error.message;
          continue;
        }
        const part = data.candidates?.[0]?.content?.parts?.find(p => p.inlineData);
        if (part && part.inlineData && part.inlineData.data) {
          return res.status(200).json({
            audioBase64: part.inlineData.data,
            mimeType: part.inlineData.mimeType || "audio/L16;rate=24000"
          });
        }
      }
      return res.status(500).json({ error: "AI音声生成エラー: " + lastErr });
    }

        async function callGemini(textPrompt, jsonMode = false) {
      // 一覧取得の通信を省き、高速・高精度モデルを直接順番に試行する
      const models = [
        "models/gemini-2.5-flash",
        "models/gemini-flash-latest",
        "models/gemini-2.5-flash-lite",
        "models/gemini-flash-lite-latest"
      ];
      let lastError = "AI応答エラー";

      for (let i = 0; i < models.length; i++) {
        const modelName = models[i];
        const reqBody = {
          contents: [{ parts: [{ text: textPrompt }] }]
        };
        if (jsonMode) {
          reqBody.generationConfig = { responseMimeType: "application/json" };
        }
        // 2.5系の過剰な長考（thinking）を抑えて応答スピードを2〜3倍高速化
        if (modelName.indexOf("2.5") !== -1) {
          reqBody.generationConfig = Object.assign({}, reqBody.generationConfig, {
            thinkingConfig: { thinkingBudget: 0 }
          });
        }

        const response = await fetch(host + modelName + ":generateContent", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify(reqBody)
        });
        const rawText = await response.text();
        let data;
        try {
          data = JSON.parse(rawText);
        } catch (e) {
          lastError = "HTTP " + response.status + " (" + modelName + ")";
          continue;
        }
        if (data.error) {
          lastError = data.error.message + " (" + modelName + ")";
          continue;
        }
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return text;
      }
      throw new Error(lastError);
    }


    if (action === "ask") {
      const askPrompt = "日本語教師として、次のJLPT問題で「" + body.wrong + "」が不正解で「" + body.correct + "」が正解になる理由を、やさしい日本語で3行以内で簡潔に説明してください。\n問題：" + body.q;
      const reply = await callGemini(askPrompt);
      return res.status(200).json({ text: reply });
    }

    if (action === "translate") {
      const transPrompt = "次の解説文を自然な「" + body.lang + "」に翻訳してください。翻訳文のみ出力。\n\n" + body.text;
      const reply = await callGemini(transPrompt);
      return res.status(200).json({ text: reply });
    }

    if (action === "word_lookup") {
      const wordPrompt = "日本語の単語「" + body.word + "」について、JLPT学習者向けに以下の形式で簡潔に意味を教えてください（4行以内）：\n・読み方（ひらがな）：\n・やさしい日本語の意味：\n・English / Tiếng Việt / नेपाली / မြန်မာ での短い訳：";
      const reply = await callGemini(wordPrompt);
      return res.status(200).json({ text: reply });
    }

    if (action === "rp_chat") {
      const turnCount = Number(body.turnCount || 1);
      const rpPrompt =
        "あなたは日本語会話ロールプレイの相手役です。以下の設定になりきって、実際の日常会話と同じように短く自然な日本語（1〜2文）で返答してください。\n" +
        "【設定】" + body.persona + "\n" +
        "【学習者の達成ミッション】" + body.mission + "\n" +
        "【現在の会話往復数】" + turnCount + "往復目\n" +
        "【これまでの会話】\n" + body.history + "\n" +
        "【最重要ルール】\n" +
        "1. 誘導質問の禁止：学習者が自分からミッションの項目を言い出すまで、あなたから内容を先回りして聞いたりヒントを出したりすることは絶対に禁止です。\n" +
        "2. 単語のみの発言への対応：学習者の発言が「予約」「熱」「休み」などの単語だけだった場合は、「単語だけだと会話になりません。もう少し文章でお話しいただけますか？」と促すこと。\n" +
        "3. 深掘り質問：ミッションを伝えただけで即終了せず、日時・理由・条件のすり合わせなどの確認質問を必ず1つ投げかけて会話を続けてください。\n" +
        "4. 終了条件：最低4往復以上のキャッチボールが行われ、すべて完了したときだけ done を true にすること。\n" +
        "【厳守】必ず以下のJSON形式のみ出力してください（マークダウン記号は不要）:\n" +
        "{\"reply\":\"相手役の返答セリフ（ふりがな括弧は絶対に入れないこと）\",\"achieved\":[true,false],\"done\":false}";

      const raw = await callGemini(rpPrompt);
      const clean = raw.replace(/```json|```/g, "").trim();
      return res.status(200).setHeader("Content-Type", "application/json").send(clean);
    }

    if (action === "rp_eval") {
      const evalPrompt =
        "あなたは日本語教師です。以下のロールプレイ会話を見て、学習者の日本語を採点・講評してください。\n" +
        "【設定】" + body.persona + "\n" +
        "【ミッション】" + body.mission + "\n" +
        "【会話履歴】\n" + body.history + "\n" +
        "以下の項目でわかりやすく出力してください（300文字以内）：\n" +
        "・総合スコア：〇〇 / 100点\n" +
        "・会話のキャッチボール力：\n" +
        "・相手の年齢・立場に合った敬語・話し方ができたか：\n" +
        "・もっと自然になる表現アドバイス：";

      const feedback = await callGemini(evalPrompt);
      return res.status(200).json({ text: feedback });
    }

    if (action === "rp_scenario") {
      const genPrompt =
        "日本語学習者向けに、日本の日常生活・アルバイト・会社・病院・役所・お店などからランダムな1場面を選び、会話のキャッチボールが続くロールプレイ設定を1つ作成してください。\n" +
        "※毎回違う年齢（20代〜70代）・性別・職業・リアルなシチュエーションを作ること。\n" +
        "※opener（最初のセリフ）は、「いらっしゃいませ。」「こんにちは。どうなさいましたか？」「お疲れさま。どうしたの？」のように10〜20文字程度の短い挨拶・呼びかけのみにし、誘導は一切含めないこと。\n" +
        "【厳守】必ず以下のJSON形式のみ出力してください（マークダウン記号は不要）：\n" +
        "{\"role\":\"相手の職業・立場\",\"ageLabel\":\"年齢と性別（例：40代・男性）\",\"ageGroup\":\"youngまたはmiddleまたはsenior\",\"gender\":\"maleまたはfemale\",\"outfit\":\"medicalまたはshopまたはsuitまたはcasual\",\"mood\":\"smileまたはnormalまたはpain\",\"trait\":\"性格と話し方の特徴（1文）\",\"opener\":\"相手の最初の短い挨拶セリフ（ふりがな括弧なし）\",\"missions\":[\"①最初に伝える用件\",\"②会話の流れの中で自分から切り出して伝える追加の要望・条件\"]}";

      const raw = await callGemini(genPrompt);
      const clean = raw.replace(/```json|```/g, "").trim();
      return res.status(200).setHeader("Content-Type", "application/json").send(clean);
    }
        // 6. AI発信のおしゃべり＆リアルタイム文法・表現添削
    if (action === "free_chat") {
      const chatPrompt =
        "あなたは親切で明るい日本語の会話パートナー（日本語教師）です。学習者と楽しく自然な日本語のキャッチボールをしながら、直前の学習者の日本語をチェックしてください。\n" +
        "【会話テーマ】" + (body.topic || "日常の何気ない会話") + "\n" +
        "【これまでの会話履歴】\n" + (body.history || "（会話開始）") + "\n" +
        "【厳守ルール】\n" +
        "1. 単語だけで答えられない質問（オープンクエスチョン）をする：あなたの返答(reply)は、学習者の発言への共感・リアクション（1文）＋「なぜですか？」「どんなところが〜ですか？」「〜についてどう思いますか？」のように理由や感想を文章で話したくなる次の質問（1文）で構成すること。\n" +
        "2. 単語のみの返答への対応：学習者が「はい」「晴れ」「ラーメン」など単語だけで答えた場合は、correctionで「単語だけでなく、ぜひ文章で答えてみましょう！（例：『今日はとてもいい天気です』）」と優しく促し、replyでも文章で話すよう誘導すること。\n" +
        "3. リアルタイム添削(correction)：学習者の直前の発言に文法・助詞・活用・不自然な言い回しがあれば、「💡 添削：『〇〇』→『△△』（理由を1文でやさしく）」と書くこと。間違いがなく自然であれば「✨ 自然な日本語です！」と書くこと。（会話開始時で学習者の発言がまだない場合は空文字\"\"にすること）\n" +
        "4. ふりがな括弧（）は絶対に入れないこと。\n" +
        "【厳守】必ず以下のJSON形式のみ出力してください（マークダウン記号は不要）：\n" +
        "{\"reply\":\"AIの返答と次の質問（2文以内）\",\"correction\":\"直前の学習者の発言に対する添削コメント\"}";

      const raw = await callGemini(chatPrompt);
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      const clean = jsonMatch ? jsonMatch[0] : raw.replace(/```json|```/g, "").trim();
      return res.status(200).setHeader("Content-Type", "application/json").send(clean);
    }

        let prompt = "";
      const baseRule =
      "【厳守ルール（日本語の自然さ最優先）】" +
      "1. 選択肢4つ(o)は必ずすべて異なる文字列にすること（重複禁止）。" +
      "2. 問題文(q)の中には、絶対に「次の文の〜選びなさい」「【】の読みを答えなさい」などの設問指示文を書かないこと（例文・設問本体のみ書くこと）。" +
      "3. 空欄問題の作り方（最重要）：必ず最初に『100%自然で正しい日本語の完成文（completed_sentence）』を作り、そこから1語（または1フレーズ）だけを抜き出して answer_text にし、抜き出した場所だけを（　　　）にすること。絶対に空欄の外に『〜して』を残して動詞の辞書形を入れるような接続ミス（例：『やり方を見直すして』『開発中取り組んでいる』）を作らないこと。" +
      "4. 出題項目ごとの形式を100%厳守すること：" +
      "・『漢字読み』：完成文中の対象漢字だけを【】で囲み（例：胃の【痛み】）、選択肢はひらがな4つ。" +
      "・『表記』：完成文中の対象ひらがなだけを【】で囲み（例：あしたは【てんき】だ）、選択肢は漢字4つ。" +
      "・『文脈規定』『語形成』：空欄は下線＿＿＿を使わず、必ず全角括弧（　　　）を使うこと。" +
      "・『文法』『文の文法1』『文章の文法』：空欄は必ず全角括弧（　　　）を使い、選択肢(o)には単なる名詞・一般動詞の単語（例：顔・話・声・態度など）を絶対に並べないこと！必ず助詞・活用形・文型表現（例：かのような・かのように・かのようだ・かのようで、〜にもかかわらず、〜おかげで等）の文法事項を問う4択にすること。" +
      "・『言い換え』『言い換え類義』：空欄を作らず、例文中の対象語句だけを【】で囲み（例：彼は毎日【熱心に】勉強している）、意味が最も近い言い換え表現を4択にすること。" +
      "・『用法』：空欄を作らず、q には対象語句（例：【解決】）だけを書き、選択肢(o)の4つすべてにその言葉を使った短文を入れて正しい使い方を1つ選ばせること。" +
      "・『読解（内容理解・統合理解・情報検索）』：空欄（　　　）を作らず、本文や案内チラシを passage に書き、設問文だけを q に書くこと。" +
      "・『文の組み立て★』：qは空欄にせず完成文を書き、order_parts に正しい語順の4文節配列を入れること。" +
      "5. 聴解のaudioには()ふりがなを絶対に入れないこと。";

    function getRubyRule(lv) {
      if (lv === "N4") {
        return "【ふりがな基準：N4】N5〜N4の超基本漢字（日・人・行・見・食・大・小・時間・学校など）にはふりがなを付けないこと。N4後半〜N3以上の難しい漢字にのみ「漢字（ふりがな）」を付けること。";
      }
      if (lv === "N2") {
        return "【ふりがな基準：N2】N3までの日常漢字・一般語彙（仕事・会社・経験・必要・確認・連絡など）には絶対にふりがなを付けないこと。N2後半〜N1レベルの難読漢字にのみ「漢字（ふりがな）」を付けること。";
      }
      if (lv === "N3") {
        return "【ふりがな基準：N3】N4までの基礎漢字（今日・仕事・会社・友達・料理・電車・病院など）には絶対にふりがなを付けないこと。N3レベルのやや難しい漢字にのみ「漢字（ふりがな）」を付けること。";
      }
      return "【ふりがな基準：ミックス】N4基礎漢字にはふりがなを付けず、各問題のレベル(N4/N3/N2)に応じた難読漢字にのみ「漢字（ふりがな）」を付けること。";
    }

    const verifyRule =
      "【解答・解説の精度保証ルール】" +
      "1. completed_sentence（正解を入れた完成文）が日本語として100%自然で文法・コロケーションに誤りがないか厳しく点検すること。" +
      "2. answer_text には、選択肢配列 o の中から【正解となる1つの文字列と完全一致する文字列】をそのまま入れること。" +
      "3. 解説(e)の中では『1番が正解』『一番上が正しい』のように選択肢の順番や番号を書かないこと。必ず単語や文法の文字列そのものを使って、①なぜそれが正解か、②他の選択肢がなぜ誤りか、を具体的に解説すること。";

    const jsonSchema = "[{\"lv\":\"N4/N3/N2\",\"g\":\"文字・語彙/文法/読解/聴解\",\"item\":\"出題項目名\",\"completed_sentence\":\"正解を入れた100%自然な完成文\",\"passage\":\"読解問題のみ：本文または案内資料\",\"q\":\"設問文\",\"prefix\":\"★問題のみ：空欄の前の文\",\"order_parts\":[\"★問題のみ：1番目の語\",\"2番目の語\",\"3番目の語\",\"4番目の語\"],\"suffix\":\"★問題のみ：空欄の後ろの文\",\"audio\":\"\",\"dict\":[],\"o\":[\"選択肢1\",\"選択肢2\",\"選択肢3\",\"選択肢4\"],\"verify\":\"各選択肢の正誤根拠\",\"answer_text\":\"正解の選択肢の文字列そのもの\",\"e\":\"【正解の理由】〜【他の選択肢が誤りである理由】〜\"}]";

    if (action === "mock_block") {
      const lv = body.lv || "N3";
      const sec = body.sec || "文字・語彙";
      const count = Math.min(body.count || 10, 10);
      const subGuide = body.guide || "";
      prompt = "JLPT「" + lv + "」【" + sec + "】の4択問題を" + count + "問作成。内訳:" + subGuide + "。" + baseRule + verifyRule + getRubyRule(lv) + "★並べ替え問題は必ずprefix・order_parts(4要素)・suffixを埋めること。聴解は「男：〜 女：〜」をaudioに記入。JSON配列のみ出力:" + jsonSchema;
    } else if (action === "diag_block") {
      const sec = body.sec || "文字・語彙";
      prompt = "JLPT実力診断【" + sec + "】の4択問題をN4を2問、N3を2問、N2を2問（計6問）作成。" + baseRule + verifyRule + "【ふりがな基準】N4問題はそのレベルに合った難読語のみ、N3問題はN4漢字にふりがな不要、N2問題はN3までの日常漢字にふりがな不要。聴解は「男：〜 女：〜」をaudioに記入。JSON配列のみ出力:" + jsonSchema;
    } else {
      const lv = body.lv || "N4〜N2ミックス";
      const gn = body.gn || "全ジャンル";
      const qCount = Math.min(body.count || 3, 5);
      const isListening = /聴解|課題理解|ポイント理解|概要理解|発話表現|即時応答/.test(gn);

      if (isListening) {
        prompt =
          "あなたはJLPT（日本語能力試験）の聴解問題作成者です。レベル「" + lv + "」、出題形式「" + gn + "」の聴解4択問題を" + qCount + "問作成してください。\n" +
          "【厳守事項】\n" +
          "1. 文字・語彙・漢字読み・文法問題は絶対に作らないこと。必ずすべての問題の g を「聴解」、item を「" + gn + "」にすること。\n" +
          "2. すべての問題の audio に、自然な日本語の会話スクリプトを必ず入れること（audioにはふりがな括弧を絶対に入れないこと）。\n" +
          "3. q には音声を聞いたあとの質問文を入れること。\n" +
          "4. 選択肢4つ(o)はすべて異なる内容にすること。\n" +
          verifyRule +
          "JSON配列のみ出力:" + jsonSchema;
      } else {
        prompt =
          "JLPT対策4択問題を" + qCount + "問作成。レベル「" + lv + "」、出題項目「" + gn + "」。\n" +
          "【重要】指定された出題項目「" + gn + "」以外のジャンルは絶対に出題しないこと。\n" +
          baseRule + verifyRule + getRubyRule(lv) +
          "★並べ替えや情報検索ポスターも対象なら再現。JSON配列のみ出力:" + jsonSchema;
      }
    }

    const rawOutput = await callGemini(prompt, true);
    const jsonMatch = rawOutput.match(/\[[\s\S]*\]/);
    const cleanJson = jsonMatch ? jsonMatch[0] : rawOutput.replace(/```json|```/g, "").trim();

    let parsed = JSON.parse(cleanJson);
    if (Array.isArray(parsed)) {
      parsed = parsed.map(item => {
        if (!item || !Array.isArray(item.o)) return null;
        item.o = item.o.map(s => String(s).trim());

        // ★並べ替え問題（4パーツ揃っている場合のみ生成し、不完全な問題は除外する）
        const isStarQuestion = /組み立て|★/.test(String(item.item || ""));
        if (isStarQuestion) {
          if (!Array.isArray(item.order_parts) || item.order_parts.length !== 4) {
            return null;
          }
          const parts = item.order_parts.map(s => String(s).trim()).filter(Boolean);
          if (parts.length !== 4 || new Set(parts).size !== 4) {
            return null;
          }
          const starPos = Math.floor(Math.random() * 4);
          const targetWord = parts[starPos];
          const slots = [0, 1, 2, 3].map(i => (i === starPos ? "★" : "＿＿＿"));
          const pre = (item.prefix || "").trim();
          const suf = (item.suffix || "").trim();
          item.q = `${pre} ${slots.join(" ")} ${suf}`.trim();

          const shuffled = [...parts].sort(() => Math.random() - 0.5);
          item.o = shuffled;
          item.a = shuffled.indexOf(targetWord);

          const orderFlow = parts.map((w, idx) => {
            const num = shuffled.indexOf(w) + 1;
            return idx === starPos ? `★${num}.${w}` : `${num}.${w}`;
          }).join(" → ");
          const fullSentence = `${pre}${parts.join(" ")}${suf}`;
          const origExp = item.e ? `\n${item.e}` : "";
          item.e = `【正しい順番】${orderFlow}\n【完成する文】${fullSentence}${origExp}`;
          return item;
        }

        // 1. 「文の組み立て★」以外の問題では、下線や変な括弧（例：（ s ））をすべて綺麗な全角括弧（　　　）に統一する
        if (item.q && !String(item.q).includes("★")) {
          item.q = String(item.q)
            .replace(/[_＿－ー―─\-]{2,}/g, "（　　　）")
            .replace(/[\(（][\s　a-zA-Zａ-ｚＡ-Ｚ0-9０-９]{0,2}[\)）]/g, "（　　　）");
        }

        // 2. 「漢字読み・表記・言い換え」で問題文に【】が抜けている場合、自動補完＆内部のふりがなを除去する
        const itemStr = String(item.item || "");
        if (item.q && /漢字読み|表記|言い換え/.test(itemStr)) {
          if (!String(item.q).includes("【")) {
            const expMatches = String(item.e || "").match(/「([^「」]{1,10})」/g) || [];
            for (const m of expMatches) {
              const word = m.replace(/[「」]/g, "");
              if (word && !item.o.includes(word) && String(item.q).includes(word)) {
                item.q = String(item.q).replace(word, `【${word}】`);
                break;
              }
            }
          }
          item.q = String(item.q).replace(/【([^】\(（]+)[\(（][^\)）]+[\)）】]/g, "【$1】");
        }

        // 3. answer_text（正解文字列）から正確なインデックス a を逆算
        const ansText = String(item.answer_text || "").trim();
        let foundIdx = item.o.indexOf(ansText);
        if (foundIdx === -1 && ansText) {
          const stripRuby = s => s.replace(/[\(（][^\)）]*[\)）]/g, "").trim();
          foundIdx = item.o.findIndex(opt => stripRuby(opt) === stripRuby(ansText));
        }
        if (foundIdx !== -1) {
          item.a = foundIdx;
        } else if (typeof item.a !== "number" || item.a < 0 || item.a > 3) {
          return null;
        }

        const trueAnswer = item.o[item.a];
        item.e = `【正解】「${trueAnswer}」\n${item.e || ""}`;
        return item;
      }).filter(item =>
        item && Array.isArray(item.o) && new Set(item.o).size === 4
      );
    }

    return res.status(200).json(parsed);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
