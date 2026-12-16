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

        async function getCandidateModels() {
      const fallback = ["models/gemini-2.5-flash", "models/gemini-2.5-flash-lite", "models/gemini-2.0-flash"];
      try {
        const listRes = await fetch(host + "models", {
          headers: { "x-goog-api-key": apiKey }
        });
        if (!listRes.ok) return fallback;
        const listData = await listRes.json();
        const valid = (listData.models || []).filter(function(m) {
          const n = m.name.toLowerCase();
          return m.supportedGenerationMethods &&
                 m.supportedGenerationMethods.indexOf("generateContent") !== -1 &&
                 n.indexOf("tts") === -1 &&
                 n.indexOf("image") === -1 &&
                 n.indexOf("audio") === -1 &&
                 n.indexOf("embedding") === -1;
        });
        const flashList = valid
          .filter(function(m) { return m.name.indexOf("flash") !== -1; })
          .map(function(m) { return m.name; });
        const ordered = [];
        const add = (name) => { if (name && ordered.indexOf(name) === -1) ordered.push(name); };
        add("models/gemini-2.5-flash");
        flashList.filter(n => n.indexOf("lite") === -1).forEach(add);
        flashList.forEach(add);
        fallback.forEach(add);
        return ordered.length > 0 ? ordered : fallback;
      } catch (e) {
        return fallback;
      }
    }

    async function callGemini(textPrompt, jsonMode = false) {
      const models = await getCandidateModels();
      let lastError = "AI応答エラー";
      for (let i = 0; i < Math.min(models.length, 4); i++) {
        const modelName = models[i];
        const reqBody = {
          contents: [{ parts: [{ text: textPrompt }] }]
        };
        if (jsonMode) {
          reqBody.generationConfig = { responseMimeType: "application/json" };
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
      "【厳守ルール】" +
      "1. 選択肢4つ(o)は必ずすべて異なる文字列にすること（重複禁止）。" +
      "2. ジャンル・出題項目ごとの形式を厳守すること：" +
      "・『漢字読み』は問題文の対象の漢字だけを【】で囲み（例：胃の【痛み】）、選択肢はひらがな4つ。" +
      "・『表記』は問題文の対象のひらがなだけを【】で囲み（例：あしたは【てんき】だ）、選択肢は漢字4つ（正解の読みは【】内のひらがなと100%一致させること）。" +
      "・『文脈規定』『言い換え』『用法』『文法』のみ空欄（　　　）を使い、問題文に【ひらがな】は絶対に入れないこと。" +
      "・『読解（内容理解・統合理解・情報検索）』では、絶対に空欄（　　　）を作らないこと！必ず文章本文（または案内ポスター・メール内容）を passage に書き、設問文だけを q に書くこと（情報検索の場合は、日時・場所・条件・注意事項などを改行付きで分かりやすく passage に書くこと）。" +
      "・『文の組み立て★』の場合は、qは空欄にせず完成文を書き、必ず order_parts に【正しい語順でつながる4つの文節配列】を入れること。" +
      "3. 文法・文脈の完全一致チェック（最重要）：空欄問題では、正解番号(a)の選択肢を空欄に当てはめた完成文が、前後の助詞や文末と100%自然につながり、文末が重複しないか必ず確認すること。" +
      "4. 唯一正解の厳守（最重要）：4つの選択肢のうち、文脈・文法・接続のすべてにおいて成立するのは正解(a)の1つだけにすること。意味が似ていて『どちらも正解にとれる紛らわしい誤答（例：〜ので と 〜から が両方入る文など）』は絶対に作らず、誤答3つは明確に不自然または文法誤りになる選択肢にすること。" +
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
      "【解答・解説の精度保証ルール（最重要）】" +
      "1. 必ず最初に verify 欄で選択肢4つの正誤理由を1つずつ検証すること。" +
      "2. answer_text には、選択肢配列 o の中から【正解となる1つの文字列と1文字も違わず完全一致する文字列】をそのまま入れること。" +
      "3. 解説(e)の中では絶対に『1番が正解』『一番上が正しい』『2つ目の〜』のように選択肢の順番や番号を書かないこと（アプリ側で選択肢をシャッフルするため）。必ず単語や文法の文字列そのものを使って、①なぜそれが正解か、②他の選択肢がなぜ誤りか、を具体的に解説すること。";

    const jsonSchema = "[{\"lv\":\"N4/N3/N2\",\"g\":\"文字・語彙/文法/読解/聴解\",\"item\":\"出題項目名\",\"passage\":\"読解問題のみ：本文または案内ポスター・メール全文（読解以外は空文字）\",\"q\":\"設問文\",\"prefix\":\"★問題のみ：空欄の前の文\",\"order_parts\":[\"★問題のみ：1番目の語\",\"2番目の語\",\"3番目の語\",\"4番目の語\"],\"suffix\":\"★問題のみ：空欄の後ろの文\",\"audio\":\"\",\"dict\":[],\"o\":[\"選択肢1\",\"選択肢2\",\"選択肢3\",\"選択肢4\"],\"verify\":\"各選択肢の正誤根拠\",\"answer_text\":\"正解の選択肢の文字列そのもの\",\"e\":\"【正解の理由】〜【他の選択肢が誤りである理由】〜\"}]";

    if (action === "mock_block") {
      const lv = body.lv || "N3";
      const sec = body.sec || "文字・語彙";
      const count = Math.min(body.count || 10, 10);
      const subGuide = body.guide || "";
      prompt = "JLPT「" + lv + "」【" + sec + "】の4択問題を" + count + "問作成。内訳:" + subGuide + "。" + baseRule + verifyRule + getRubyRule(lv) + "聴解は「男：〜 女：〜」をaudioに記入。JSON配列のみ出力:" + jsonSchema;
    } else if (action === "diag_block") {
      const sec = body.sec || "文字・語彙";
      prompt = "JLPT実力診断【" + sec + "】の4択問題をN4を2問、N3を2問、N2を2問（計6問）作成。" + baseRule + verifyRule + "【ふりがな基準】N4問題はそのレベルに合った難読語のみ、N3問題はN4漢字にふりがな不要、N2問題はN3までの日常漢字にふりがな不要。聴解は「男：〜 女：〜」をaudioに記入。JSON配列のみ出力:" + jsonSchema;
    } else {
      const lv = body.lv || "N4〜N2ミックス";
      const gn = body.gn || "全ジャンル";
      const isListening = /聴解|課題理解|ポイント理解|概要理解|発話表現|即時応答/.test(gn);

      if (isListening) {
        prompt =
          "あなたはJLPT（日本語能力試験）の聴解問題作成者です。レベル「" + lv + "」、出題形式「" + gn + "」の聴解4択問題を4問作成してください。\n" +
          "【厳守事項】\n" +
          "1. 文字・語彙・漢字読み・文法問題は絶対に作らないこと。必ずすべての問題の g を「聴解」、item を「" + gn + "」にすること。\n" +
          "2. すべての問題の audio に、自然な日本語の会話スクリプト（例：「男：すみません、資料のコピーは終わりましたか。\\n女：あ、すみません。今コピー機が混んでいて、あと5分ほどかかります。\\n男：わかりました。じゃあ先に会議室に行っていますね。」）を必ず入れること（audioにはふりがな括弧を絶対に入れないこと）。\n" +
          "3. q には音声を聞いたあとの質問文（例：「男の人はこのあとまず何をしますか。」）を入れること。\n" +
          "4. 選択肢4つ(o)はすべて異なる内容にすること。\n" +
          verifyRule +
          "JSON配列のみ出力:" + jsonSchema;
      } else {
        prompt =
          "JLPT対策4択問題を4問作成。レベル「" + lv + "」、出題項目「" + gn + "」。\n" +
          "【重要】指定された出題項目「" + gn + "」以外のジャンル（勝手に漢字読みに変える等）は絶対に出題しないこと。\n" +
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

        // ★並べ替え問題（プログラム側で順番・正解・解説を100%確定生成）
        if (Array.isArray(item.order_parts) && item.order_parts.length === 4) {
          const parts = item.order_parts.map(s => String(s).trim());
          if (new Set(parts).size === 4) {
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
        }

        // 通常問題：answer_text（正解文字列）から正確なインデックス a をプログラムで逆算する
        const ansText = String(item.answer_text || "").trim();
        let foundIdx = item.o.indexOf(ansText);
        if (foundIdx === -1 && ansText) {
          // ふりがな表記の微妙な違いを吸収して一致検索
          const stripRuby = s => s.replace(/[\(（][^\)）]*[\)）]/g, "").trim();
          foundIdx = item.o.findIndex(opt => stripRuby(opt) === stripRuby(ansText));
        }
        if (foundIdx !== -1) {
          item.a = foundIdx;
        } else if (typeof item.a !== "number" || item.a < 0 || item.a > 3) {
          return null; // 正解が選択肢と一致しない問題は除外
        }

        // 解説の先頭にプログラム確定の正解文字列を明記し、番号の食い違いをゼロにする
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
