import { defineRule, eslintCompatPlugin, type ESTree } from '@oxlint/plugins'

/**
 * Require a blank line around multi-line class members, mirroring how `anti-slop/require-readable-spacing` spaces
 * statements. Consecutive single-line members, such as fields, stay grouped.
 */
const classMemberSpacingRule = defineRule({
  meta: {
    type: 'layout',
    docs: { description: 'Require a blank line around multi-line class members.' },
    fixable: 'whitespace',
    messages: { missingBlankLine: 'Expected blank line before this class member.' },
    schema: [],
  },
  createOnce(context) {
    return {
      ClassBody(body: ESTree.ClassBody) {
        for (const [index, member] of body.body.slice(1).entries()) {
          const previous = body.body[index]

          if (isSingleLine(previous) && isSingleLine(member)) continue
          const first = context.sourceCode.getCommentsBefore(member)[0] ?? member

          if (first.loc.start.line - previous.loc.end.line > 1) continue
          const lineStart = first.range[0] - first.loc.start.column

          context.report({
            node: member,
            messageId: 'missingBlankLine',
            fix: (fixer) => fixer.insertTextAfterRange([lineStart, lineStart], '\n'),
          })
        }
      },
    }
  },
})

/** Project lint rules that neither the Cloudflare preset nor the vendored anti-slop plugin provide. */
export default eslintCompatPlugin({
  meta: { name: 'ks' },
  rules: { 'class-member-spacing': classMemberSpacingRule },
})

function isSingleLine(node: ESTree.Node): boolean {
  return node.loc.start.line === node.loc.end.line
}
