exports.handler = async function(event) {
  const apiKey = (process.env.GEMINI_API_KEY || "").replace(/\s+/g, "");
  if (!apiKey) {
    return { statusCode: 500, body: JSON.stringify({ error: "APIキーが設定されていません" }) };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const action = body.action || "generate";
    const url = "https://googleapis.com";
    const headers = {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    };

    if (action === "ask") {
      const askPrompt = `あなたは優しい日本語教師です。学生が次のJLPT問題で間違えました。
問題文：${body.q}
学生が選んだ間違い：${body.wrong}
正しい答え：${body.correct}
「なぜ『${body.wrong}』ではダメなのか」を、やさしい日本語で3〜4行で簡潔に説明してください。`;
      const res = await fetch(url, {
        method: "POST", headers: headers,
        body: JSON.stringify({ contents: [{ parts: [{ text: askPrompt }] }] })
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error.message);
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: data.candidates.at(0).content.parts.at(0).text }) };
    }

    if (action === "translate") {
      const transPrompt = `次の日本語の解説文を自然な「${body.lang}」に翻訳してください。翻訳文のみ出力。\n\n${body.text}`;
      const res = await fetch(url, {
        method: "POST", headers: headers,
        body: JSON.stringify({ contents: [{ parts: [{ text: transPrompt }] }] })
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error.message);
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: data.candidates.at(0).content.parts.at(0).text }) };
    }

    let prompt = "";
    if (action === "mock_block") {
      const lv = body.lv || "N3";
      const sec = body.sec || "文字・語彙";
      const count = body.count || 15;
      const subGuide = body.guide || "";
      prompt = `あなたはJLPT（日本語能力試験）の出題委員です。
「${lv}」本試験の【${sec}】セクションの問題を、指定された出題形式・順番通りにぴったり「${count}問」作成してください。
【出題内訳・形式指示】${subGuide}
※各問題に具体的な構成要素名（item：漢字読み/表記/語形成/文脈規定/言い換え類義/用法/文の文法1/文の組み立て★/文章の文法/内容理解(短文)/内容理解(中文)/内容理解(長文)/統合理解/情報検索/課題理解/ポイント理解/概要理解/発話表現/即時応答/統合理解(聴解) のいずれか）を必ず入れること。
※対象レベルより難しい漢字には「漢字(かんじ)」でふりがなを振ること。
※聴解の場合は「男：〜　女：〜」の会話スクリプトをaudioに入れること。
必ず以下のJSON配列形式のみ（マークダウンや説明文なし）で出力してください。
[{"lv":"${lv}","g":"${sec}","item":"構成要素名","q":"問題文","audio":"聴解のみ会話文、他は空文字","dict":[],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"丁寧な解説"}]`;
    } else if (action === "diag_block") {
      const sec = body.sec || "文字・語彙";
      prompt = `あなたはJLPT（日本語能力試験）の出題委員です。
実力診断テストの【${sec}】分野として、N4レベルを3問、N3レベルを3問、N2レベルを3問（合計9問）作成してください。
※各問題に正しいレベル（"N4" または "N3" または "N2"）と、具体的な構成要素名（item：漢字読み/表記/語形成/文脈規定/言い換え類義/用法/文の文法1/文の組み立て★/文章の文法/内容理解(短文)/内容理解(中文)/内容理解(長文)/情報検索/課題理解/ポイント理解/概要理解/即時応答 など）を必ず入れること。
※聴解は「男：〜　女：〜」の会話をaudioに入れること。
必ず以下のJSON配列形式のみ（マークダウンや説明文なし）で出力してください。
[{"lv":"N4/N3/N2","g":"${sec}","item":"構成要素名","q":"問題文","audio":"聴解のみ会話文、他は空文字","dict":[],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"丁寧な解説"}]`;
    } else {
      const lv = body.lv || "N4〜N2ミックス";
      const gn = body.gn || "全ジャンル";
      prompt = `JLPT対策4択問題を5問作成。レベル「${lv}」、指定分野・構成要素「${gn}」。
※指定された構成要素（例：漢字読み、表記、語形成、文脈規定、言い換え類義、用法、文の文法1、文の組み立て★、文章の文法、内容理解(短文/中文/長文)、統合理解、情報検索、課題理解、ポイント理解、概要理解、発話表現、即時応答、統合理解(聴解)）に厳密に従って5問作ること。
※難しい漢字には「漢字(かんじ)」でルビを振り、dictも作成すること。
JSON配列のみ出力:[{"lv":"N4/N3/N2","g":"文字・語彙/文法/読解/聴解","item":"具体的な構成要素名","q":"問題文","audio":"聴解のみ会話文、他は空文字","dict":[{"w":"漢字語","r":"よみ","m":"意味"}],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"丁寧な解説"}]`;
    }

    const response = await fetch(url, {
      method: "POST", headers: headers,
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
    });
    const data = await response.json();
    if (data.error) throw new Error(data.error.message);

    const rawText = data.candidates.at(0).content.parts.at(0).text;
    const cleanJson = rawText.replace(/```json|```/g, "").trim();

    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: cleanJson };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message + (err.cause ? " (" + err.cause.message + ")" : "") }) };
  }
};
