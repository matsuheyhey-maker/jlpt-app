exports.handler = async function(event) {
  const apiKey = (process.env.GEMINI_API_KEY || "").replace(/\s+/g, "");
  if (!apiKey) {
    return { statusCode: 500, body: JSON.stringify({ error: "APIキーが設定されていません" }) };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const action = body.action || "generate";

    // AQ.形式(Vertex AI Express)は ?key= 方式、AIzaSy形式は generativelanguage 方式で確実に接続
    const endpoints = apiKey.startsWith("AQ.")
      ? [
          {
            url: "https://googleapis.com" + encodeURIComponent(apiKey),
            headers: { "Content-Type": "application/json" }
          },
          {
            url: "https://googleapis.com" + encodeURIComponent(apiKey),
            headers: { "Content-Type": "application/json" }
          },
          {
            url: "https://googleapis.com" + encodeURIComponent(apiKey),
            headers: { "Content-Type": "application/json" }
          }
        ]
      : [
          {
            url: "https://googleapis.com" + encodeURIComponent(apiKey),
            headers: { "Content-Type": "application/json" }
          },
          {
            url: "https://googleapis.com" + encodeURIComponent(apiKey),
            headers: { "Content-Type": "application/json" }
          }
        ];

    async function callGemini(textPrompt) {
      let lastErr = "";
      for (const ep of endpoints) {
        try {
          const res = await fetch(ep.url, {
            method: "POST",
            headers: ep.headers,
            body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: textPrompt }] }] })
          });
          const rawText = await res.text();
          let data;
          try {
            data = JSON.parse(rawText);
          } catch (e) {
            lastErr = `HTTP ${res.status}`;
            continue;
          }
          if (data.error) {
            lastErr = data.error.message || JSON.stringify(data.error);
            continue;
          }
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) return text;
        } catch (e) {
          lastErr = e.message;
        }
      }
      throw new Error("APIエラー: " + lastErr);
    }

    if (action === "ask") {
      const askPrompt = `日本語教師として、次のJLPT問題で「${body.wrong}」が不正解で「${body.correct}」が正解になる理由を、やさしい日本語で3行以内で簡潔に説明してください。\n問題：${body.q}`;
      const reply = await callGemini(askPrompt);
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: reply }) };
    }

    if (action === "translate") {
      const transPrompt = `次の解説文を自然な「${body.lang}」に翻訳してください。翻訳文のみ出力。\n\n${body.text}`;
      const reply = await callGemini(transPrompt);
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: reply }) };
    }

    let prompt = "";
    if (action === "mock_block") {
      const lv = body.lv || "N3";
      const sec = body.sec || "文字・語彙";
      const count = Math.min(body.count || 10, 10);
      const subGuide = body.guide || "";
      prompt = `JLPT「${lv}」【${sec}】の4択問題を${count}問作成。内訳:${subGuide}。聴解は「男：〜 女：〜」をaudioに記入。JSON配列のみ出力:[{"lv":"${lv}","g":"${sec}","item":"出題項目名","q":"問題文","audio":"","dict":[],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"簡潔な解説"}]`;
    } else if (action === "diag_block") {
      const sec = body.sec || "文字・語彙";
      prompt = `JLPT実力診断【${sec}】の4択問題をN4を2問、N3を2問、N2を2問（計6問）作成。聴解は「男：〜 女：〜」をaudioに記入。JSON配列のみ出力:[{"lv":"N4/N3/N2","g":"${sec}","item":"出題項目名","q":"問題文","audio":"","dict":[],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"簡潔な解説"}]`;
    } else {
      const lv = body.lv || "N4〜N2ミックス";
      const gn = body.gn || "全ジャンル";
      prompt = `JLPT対策4択問題を3問作成。レベル「${lv}」、出題項目「${gn}」。★並べ替えや情報検索ポスター、聴解(男：〜 女：〜)も対象なら再現。難しい漢字に(ふりがな)付与。JSON配列のみ出力:[{"lv":"N4/N3/N2","g":"文字・語彙/文法/読解/聴解","item":"出題項目名","q":"問題文","audio":"","dict":[{"w":"漢字語","r":"よみ","m":"意味"}],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"簡潔な解説"}]`;
    }

    const rawOutput = await callGemini(prompt);
    const cleanJson = rawOutput.replace(/```json|```/g, "").trim();

    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: cleanJson };
  } catch (err) {
    return { statusCode: 500, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: err.message }) };
  }
};
