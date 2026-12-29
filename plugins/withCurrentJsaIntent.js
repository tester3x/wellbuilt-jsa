const { withMainActivity } = require('expo/config-plugins');

// Android can recreate a singleTask activity from yesterday's intent and deliver
// today's launch before React has listeners. Both Router and Linking.getInitialURL
// read Activity.intent, which otherwise stays on the original request.
function patch(source) {
  const marker = '// WB current JSA launch';
  if (source.includes(marker)) return source;
  const anchor = '  override fun onCreate(';
  if (!source.includes(anchor) || /fun\s+onNewIntent\s*\(/.test(source)) {
    throw Error('Check JSA MainActivity intent handling before building');
  }
  return source.replace(anchor, [
    '  ' + marker,
    '  override fun onNewIntent(intent: android.content.Intent) {',
    '    if (intent.action == android.content.Intent.ACTION_VIEW && intent.data?.scheme == "jsaapp") {',
    '      setIntent(intent)',
    '    }',
    '    super.onNewIntent(intent)',
    '  }',
    '',
    anchor,
  ].join('\n'));
}

module.exports = config => withMainActivity(config, config => {
  config.modResults.contents = patch(config.modResults.contents);
  return config;
});
module.exports.patch = patch;
