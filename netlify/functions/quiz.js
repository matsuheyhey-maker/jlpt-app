
// Netlify Function: netlify/functions/quiz.js
// Required environment variable: GEMINI_API_KEY
// Optional environment variable: GEMINI_MODEL

const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(payload)
  };
}

async function callGemini(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error(
      "NetlifyにGEMINI_API_KEYが設定されていません。Site configuration > Environment variablesを確認してください。"
    );
  }

  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }]
        }
      ]
    })
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      data?.error?.message ||
      `Gemini API error: HTTP ${response.status}`;
    throw new Error(message);
  }

  const text = data?.candidates?.[0]?.content?.parts
    ?.map(part => part.text || "")
    .join("")
    .trim();

  if (!text) {
    const reason = data?.promptFeedback?.blockReason ||
      data?.candidates?.[0]?.finishReason ||
      "Geminiから文章が返されませんでした";
    throw new Error(`Geminiの応答を取得できません: ${reason}`);
  }

  return text;
}

function extractJsonArray(text) {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");

  if (start === -1 || end === -1 || end < start) {
    throw new Error("AIの回答から問題データ(JSON配列)を見つけられませんでした。もう一度お試しください。");
  }

  const parsed = JSON.parse(cleaned.slice(start, end + 1));

  if (!Array.isArray(parsed)) {
    throw new Error("AIの回答が問題の配列形式ではありません。");
  }

  return parsed;
}

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "POSTリクエストでアクセスしてください。" });
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const action = body.action || "generate";

    // AI先生：間違えた理由を説明
    if (action === "ask") {
      const prompt = `あなたは優しい日本語教師です。学生が次のJLPT問題で間違えました。
問題文：${body.q || ""}
学生が選んだ間違い：${body.wrong || ""}
正しい答え：${body.correct || ""}
「なぜ間違いなのか」を、学習者に分かるやさしい日本語で3〜4行で簡潔に説明してください。`;

      const text = await callGemini(prompt);
      return jsonResponse(200, { text });
    }

    // 解説の翻訳
    if (action === "translate") {
      const prompt = `次の日本語の解説文を自然な「${body.lang || "英語"}」に翻訳してください。翻訳文のみ出力してください。

${body.text || ""}`;

      const text = await callGemini(prompt);
      return jsonResponse(200, { text });
    }

    let prompt = "";

    // 本試験模試の問題ブロック
    if (action === "mock_block") {
      const lv = body.lv || "N3";
      const sec = body.sec || "文字・語彙";
      const count = Number(body.count) || 15;
      const guide = body.guide || "";

      prompt = `あなたはJLPT（日本語能力試験）の出題委員です。
「${lv}」本試験の【${sec}】セクションの問題を、指定された出題形式・順番通りにぴったり${count}問作成してください。
【出題内訳・形式指示】
${guide}

各問題に具体的な構成要素名(item)を必ず入れてください。
漢字には対象レベルに合わせて必要なふりがなを付けてください。
聴解の場合は会話スクリプトをaudioに入れてください。
選択肢は必ず4つ、正解番号aは0〜3の整数にしてください。
問題の正解と解説が一致していることを確認してください。
必ずJSON配列のみを出力してください。説明文やMarkdownは不要です。
形式：
[{"lv":"${lv}","g":"${sec}","item":"構成要素名","q":"問題文","audio":"","dict":[],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"丁寧な解説"}]`;

    // 実力診断：各分野N4・N3・N2を3問ずつ
    } else if (action === "diag_block") {
      const sec = body.sec || "文字・語彙";

      prompt = `あなたはJLPT（日本語能力試験）の出題委員です。
実力診断テストの【${sec}】分野として、N4レベルを3問、N3レベルを3問、N2レベルを3問、合計9問作成してください。
各レベルの難易度を明確に区別してください。
各問題に正しいレベル(lv)と具体的な構成要素名(item)を必ず入れてください。
聴解は会話スクリプトをaudioに入れてください。
選択肢は必ず4つ、正解番号aは0〜3の整数にしてください。
正解と解説が一致していることを確認してください。
必ずJSON配列のみを出力してください。説明文やMarkdownは不要です。
形式：
[{"lv":"N4","g":"${sec}","item":"構成要素名","q":"問題文","audio":"","dict":[],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"丁寧な解説"}]`;

    // 通常の5問練習
    } else if (action === "generate") {
      const lv = body.lv || "N4〜N2ミックス";
      const gn = body.gn || "全ジャンル";

      prompt = `JLPT対策の4択問題を5問作成してください。
レベル：「${lv}」
指定分野・構成要素：「${gn}」

指定された構成要素に厳密に従ってください。
各問題に具体的な構成要素名(item)を入れてください。
対象レベルに合わせて漢字にふりがなを付け、必要な場合はdictも作成してください。
聴解の場合は会話スクリプトをaudioに入れてください。
選択肢は必ず4つ、正解番号aは0〜3の整数にしてください。
正解と解説が一致していることを確認してください。
必ずJSON配列のみを出力してください。説明文やMarkdownは不要です。
形式：
[{"lv":"N3","g":"文字・語彙","item":"漢字読み","q":"問題文","audio":"","dict":[{"w":"漢字語","r":"よみ","m":"意味"}],"o":["選択肢1","選択肢2","選択肢3","選択肢4"],"a":0,"e":"丁寧な解説"}]`;

    } else {
      return jsonResponse(400, { error: `未対応のactionです: ${action}` });
    }

    const generatedText = await callGemini(prompt);
    const questions = extractJsonArray(generatedText);

    // フロント側で使うデータ形式を最低限チェック
    for (const [index, q] of questions.entries()) {
      if (
        !q ||
        typeof q.q !== "string" ||
        !Array.isArray(q.o) ||
        q.o.length !== 4 ||
        !Number.isInteger(q.a) ||
        q.a < 0 ||
        q.a > 3
      ) {
        throw new Error(`${index + 1}問目のデータ形式が正しくありません。もう一度生成してください。`);
      }
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      },
      body: JSON.stringify(questions)
    };

  } catch (error) {
    console.error("quiz function error:", error);
    return jsonResponse(500, {
      error: error.message || "サーバーでエラーが発生しました。"
    });
  }
};
