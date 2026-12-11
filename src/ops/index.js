// All 36 Oman ESB operations, in the order of the ESB API list.
const all = [
  ...require('./product'), ...require('./resource'), ...require('./qualification'), ...require('./customer'),
  ...require('./order'), ...require('./billing'), ...require('./account'), ...require('./usage'),
  ...require('./loyalty'), ...require('./payment'), ...require('./ticket'),
].filter((o) => o && o.name);
module.exports = all;
