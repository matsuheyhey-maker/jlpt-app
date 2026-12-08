export default async function handler(req, res) {
  const apiKey = (process.env.GEMINI_API_KEY || "").replace(/\s+/g, "");
  if (!apiKey) {
    return res.status(500).json({ error: "APIキーが設定されていません" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const action = body.action || "generate";
    const host = ["https", "://generativelanguage", ".googleapis", ".com/v1beta/"].join("");

    // 1. Gemini AI音声生成（男女マルチスピーカー対応）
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
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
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

    // 2. テキスト生成用モデル自動取得
    async function getActiveModel() {
      const listRes = await fetch(host + "models", {
        headers: { "x-goog-api-key": apiKey }
      });
      const listText = await listRes.text();
      if (!listRes.ok) {
        throw new Error("モデル一覧取得エラー(" + listRes.status + ")");
      }
      const listData = JSON.parse(listText);
      const valid = (listData.models || []).filter(function(m) {
        const n = m.name.toLowerCase();
        return m.supportedGenerationMethods &&
               m.supportedGenerationMethods.indexOf("generateContent") !== -1 &&
               n.indexOf("tts") === -1 &&
               n.indexOf("image") === -1 &&
               n.indexOf("audio") === -1 &&
               n.indexOf("embedding") === -1;
      });
      const flash = valid.find(function(m) { return m.name.indexOf("lite") !== -1; }) ||
                    valid.find(function(m) { return m.name.indexOf("flash") !== -1; });
      return flash ? flash.name : (valid[0] ? valid[0].name : "models/gemini-2.5-flash");
    }

    async function callGemini(textPrompt) {
      const modelName = await getActiveModel();
      const response = await fetch(host + modelName + ":generateContent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: textPrompt }] }]
        })
      });
      const rawText = await response.text();
      let data;
      try {
        data = JSON.parse(rawText);
      } catch (e) {
        throw new Error("HTTP " + response.status + " (" + modelName + ")");
      }
      if (data.error) {
        throw new Error(data.error.message + " (" + modelName + ")");
      }
      return data.candidates[0].content.parts[0].text;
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

           // 3. ロールプレイ対話（相手役の返答 ＋ ミッション達成判定）
    if (action === "rp_chat") {
      const rpPrompt =
        "あなたは日本語会話ロールプレイの相手役です。以下の設定になりきって、実際の日常会話と同じように短く自然な日本語（1〜2文）で返答してください。\n" +
        "【設定】" + body.persona + "\n" +
        "【学習者の達成ミッション】" + body.mission + "\n" +
        "【これまでの会話】\n" + body.history + "\n" +
        "【最重要ルール】\n" +
        "1. 誘導質問の禁止：学習者が自分からミッションの項目を言い出すまで、あなたから内容を先回りして聞いたりヒントを出したりすることは絶対に禁止です。\n" +
        "2. 単語のみの発言への対応：学習者の直前の発言が「予約」「熱」「休み」「キャンセル」などの【単語だけ・極端に短い言葉】だった場合は、ミッション達成(true)にせず、「単語だけだと会話になりません。もう少し詳しくお話しいただけますか？」「〇〇をどうしたいのですか？」と、文章で話すように促す返答をしてください。\n" +
        "3. ①だけ文章で伝えられた場合は、「かしこまりました。他には何かございますか？」「うん、それで？」と受け止めるだけにし、②を自分から切り出すのを待つこと。\n" +
        "【厳守】必ず以下のJSON形式のみ出力してください（マークダウン記号は不要）:\n" +
        "{\"reply\":\"相手役の返答セリフ（ふりがな括弧は絶対に入れないこと）\",\"achieved\":[true,false],\"done\":false}\n" +
        "※achievedはミッション各項目の達成状況(true/falseの配列)、すべて文章で達成されたらdoneをtrueにして会話を自然に締めくくること。";

      const raw = await callGemini(rpPrompt);
      const clean = raw.replace(/```json|```/g, "").trim();
      return res.status(200).setHeader("Content-Type", "application/json").send(clean);
    }

    // 4. ロールプレイ終了後の採点・フィードバック
    if (action === "rp_eval") {
      const evalPrompt =
        "あなたは日本語教師です。以下のロールプレイ会話を見て、学習者の日本語を採点・講評してください。\n" +
        "【設定】" + body.persona + "\n" +
        "【ミッション】" + body.mission + "\n" +
        "【会話履歴】\n" + body.history + "\n" +
        "以下の項目でわかりやすく出力してください（300文字以内）：\n" +
        "・総合スコア：〇〇 / 100点\n" +
        "・ミッション達成度（自発的に文章で伝えられたか）：\n" +
        "・相手の年齢・立場に合った敬語・話し方ができたか：\n" +
        "・もっと自然になる表現アドバイス：";

      const feedback = await callGemini(evalPrompt);
      return res.status(200).json({ text: feedback });
    }

    // 5. ロールプレイのシチュエーション・ペルソナ無限自動生成（最初のセリフは短文のみ・誘導なし）
    if (action === "rp_scenario") {
      const genPrompt =
        "日本語学習者向けに、日本の日常生活・アルバイト・会社・病院・役所・お店・交通機関などからランダムな1場面を選び、実践的な会話ロールプレイの設定を1つ新しく作成してください。\n" +
        "※毎回違う年齢（20代〜70代）・性別・職業・リアルなシチュエーションを作ること。\n" +
        "※opener（最初のセリフ）は、「いらっしゃいませ。」「こんにちは。どうなさいましたか？」「お疲れさま。どうしたの？」のように10〜20文字程度の短い挨拶・呼びかけのみにし、用件のヒントや誘導は一切含めないこと。\n" +
        "※ミッション②は、相手からは絶対に聞き出さず、学習者自身が「あ、それと…」「もう一つお願いがあるのですが…」と自分から切り出して伝える必要がある内容にすること。\n" +
        "【厳守】必ず以下のJSON形式のみ出力してください（マークダウン記号は不要）：\n" +
        "{\"role\":\"相手の職業・立場（例：内科の受付、コンビニの店長、70代の近所の人）\",\"ageLabel\":\"年齢と性別（例：40代・男性、70代・女性）\",\"ageGroup\":\"youngまたはmiddleまたはsenior\",\"gender\":\"maleまたはfemale\",\"outfit\":\"medicalまたはshopまたはsuitまたはcasual\",\"mood\":\"smileまたはnormalまたはpain\",\"trait\":\"性格と話し方の特徴（年齢に合った自然な口調を1文で）\",\"opener\":\"相手の最初の短い挨拶セリフ（ふりがな括弧なし）\",\"missions\":[\"①学習者が最初に伝えるメインの用件\",\"②相手から聞かれる前に、学習者自身が切り出して伝えるべき追加の用件・条件\"]}";

      const raw = await callGemini(genPrompt);
      const clean = raw.replace(/```json|```/g, "").trim();
      return res.status(200).setHeader("Content-Type", "application/json").send(clean);
    }

        let prompt = "";
       const rule = "【厳守ルール】1. 4つの選択肢(o)は必ずすべて異なる文字列にすること（重複禁止）。2. 表記問題では送り仮名違い・同音異義語・似た漢字の誤答を作ること。3. 聴解のaudioには()ふりがなを絶対に入れないこと。4. 問題文・選択肢・解説で難しい漢字には必ず「漢字（ふりがな）」の形式でふりがなを付けること（絶対に「ふりがな（漢字）」の逆にしないこと）。";

      const lv = body.lv || "N3";
      const sec = body.sec || "文字・語彙";
      const count = Math.min(body.count || 10, 10);
      const subGuide = body.guide || "";
      prompt = "JLPT「" + lv + "」【" + sec + "】の4択問題を" + count + "問作成。内訳:" + subGuide + "。" + rule + "聴解は「男：〜 女：〜」をaudioに記入。JSON配列のみ出力:[{\"lv\":\"" + lv + "\",\"g\":\"" + sec + "\",\"item\":\"出題項目名\",\"q\":\"問題文\",\"audio\":\"\",\"dict\":[],\"o\":[\"選択肢1\",\"選択肢2\",\"選択肢3\",\"選択肢4\"],\"a\":0,\"e\":\"簡潔な解説\"}]";
    } else if (action === "diag_block") {
      const sec = body.sec || "文字・語彙";
      prompt = "JLPT実力診断【" + sec + "】の4択問題をN4を2問、N3を2問、N2を2問（計6問）作成。" + rule + "聴解は「男：〜 女：〜」をaudioに記入。JSON配列のみ出力:[{\"lv\":\"N4/N3/N2\",\"g\":\"" + sec + "\",\"item\":\"出題項目名\",\"q\":\"問題文\",\"audio\":\"\",\"dict\":[],\"o\":[\"選択肢1\",\"選択肢2\",\"選択肢3\",\"選択肢4\"],\"a\":0,\"e\":\"簡潔な解説\"}]";
    } else {
      const lv = body.lv || "N4〜N2ミックス";
      const gn = body.gn || "全ジャンル";
      prompt = "JLPT対策4択問題を3問作成。レベル「" + lv + "」、出題項目「" + gn + "」。" + rule + "★並べ替えや情報検索ポスター、聴解(男：〜 女：〜)も対象なら再現。JSON配列のみ出力:[{\"lv\":\"N4/N3/N2\",\"g\":\"文字・語彙/文法/読解/聴解\",\"item\":\"出題項目名\",\"q\":\"問題文\",\"audio\":\"\",\"dict\":[{\"w\":\"漢字語\",\"r\":\"よみ\",\"m\":\"意味\"}],\"o\":[\"選択肢1\",\"選択肢2\",\"選択肢3\",\"選択肢4\"],\"a\":0,\"e\":\"簡潔な解説\"}]";
    }
    if (action === "word_lookup") {
      const wordPrompt = "日本語の単語「" + body.word + "」について、JLPT学習者向けに以下の形式で簡潔に意味を教えてください（4行以内）：\n・読み方（ひらがな）：\n・やさしい日本語の意味：\n・English / Tiếng Việt / नेपाली / မြန်မာ での短い訳：";
      const reply = await callGemini(wordPrompt);
      return res.status(200).json({ text: reply });
    }


    const rawOutput = await callGemini(prompt);
    const cleanJson = rawOutput.replace(/```json|```/g, "").trim();
    return res.status(200).setHeader("Content-Type", "application/json").send(cleanJson);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
