const { encode } = require('gpt-3-encoder');

function countTokens(text) {
  if (!text) return 0;

  try {
    return encode(text).length;
  } catch (err) {
    // Fallback heuristic: ~4 chars per token
    return Math.ceil(String(text).length / 4);
  }
}

module.exports = {
  countTokens,
};

