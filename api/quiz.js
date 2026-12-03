export default async function handler(req, res) {
  const apiKey = (process.env.GEMINI_API_KEY || "").replace(/\s+/g, "");
  if (!apiKey) {
    return res.status(500).json({ error: "APIキーが設定されていません" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const action = body.action || "generate";

    // URLが自動翻訳やコピーで崩れないように分割結合
    const host = ["https", "://generativelanguage", ".googleapis", ".com/v1beta/"].join("");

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
      const flash = valid.find(function(m) { return m.name.indexOf("lite") !== -1; }) || valid.find(function(m) { return m.name.indexOf("flash") !== -1; });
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

        let prompt = "";
    const rule = "【厳守ルール】4つの選択肢(o)は必ずすべて異なる文字列にすること（同じ選択肢の重複は絶対禁止）。表記問題では送り仮名違い・同音異義語・似た漢字の誤答を作ること。";
    if (action === "mock_block") {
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
      prompt = "JLPT対策4択問題を3問作成。レベル「" + lv + "」、出題項目「" + gn + "」。" + rule + "★並べ替えや情報検索ポスター、聴解(男：〜 女：〜)も対象なら再現。難しい漢字に(ふりがな)付与。JSON配列のみ出力:[{\"lv\":\"N4/N3/N2\",\"g\":\"文字・語彙/文法/読解/聴解\",\"item\":\"出題項目名\",\"q\":\"問題文\",\"audio\":\"\",\"dict\":[{\"w\":\"漢字語\",\"r\":\"よみ\",\"m\":\"意味\"}],\"o\":[\"選択肢1\",\"選択肢2\",\"選択肢3\",\"選択肢4\"],\"a\":0,\"e\":\"簡潔な解説\"}]";
    }

    const rawOutput = await callGemini(prompt);
    const cleanJson = rawOutput.replace(/```json|```/g, "").trim();
    return res.status(200).setHeader("Content-Type", "application/json").send(cleanJson);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
