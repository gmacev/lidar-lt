const memoMethods = new Set(['useMemo', 'useCallback']);
const functionTypes = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
]);
const hookName = /^use[A-Z]/;

function findImport(sourceCode, identifier) {
    if (identifier?.type !== 'Identifier') return undefined;

    for (let scope = sourceCode.getScope(identifier); scope; scope = scope.upper) {
        const variable = scope.set.get(identifier.name);
        if (variable) {
            const definition = variable.defs.find((def) => def.type === 'ImportBinding');
            return definition?.parent?.importKind === 'type' ||
                definition?.node.importKind === 'type'
                ? undefined
                : definition;
        }
    }

    return undefined;
}

function methodName(callee) {
    if (callee.type === 'Identifier') return callee.name;
    if (callee.type !== 'MemberExpression') return undefined;
    if (!callee.computed) return callee.property.name;
    return callee.property.value;
}

function reactMethod(sourceCode, callee) {
    if (callee.type === 'Identifier') {
        const binding = findImport(sourceCode, callee);
        if (binding?.parent?.source.value === 'react' && binding.node.type === 'ImportSpecifier') {
            return binding.node.imported.name ?? binding.node.imported.value;
        }
    }

    if (callee.type === 'MemberExpression') {
        const binding = findImport(sourceCode, callee.object);
        if (
            binding?.parent?.source.value === 'react' &&
            (binding.node.type === 'ImportDefaultSpecifier' ||
                binding.node.type === 'ImportNamespaceSpecifier')
        ) {
            return methodName(callee);
        }
    }

    return undefined;
}

function enclosingFunction(sourceCode, node) {
    return sourceCode.getAncestors(node).findLast((ancestor) => functionTypes.has(ancestor.type));
}

function functionName(node) {
    return (
        node.id?.name ??
        (node.parent.type === 'VariableDeclarator' ? node.parent.id.name : undefined)
    );
}

function wrapsExternalComponent(sourceCode, component) {
    const source = findImport(sourceCode, component)?.parent?.source.value;
    return typeof source === 'string' && !/^(?:[./~#$]|@\/|@[^/]+$)/.test(source);
}

export default {
    meta: {
        type: 'suggestion',
        schema: [],
        messages: {
            component: 'Avoid React.memo(). Let React Compiler handle memoization automatically.',
            hook: 'Avoid {{method}} here. Let React Compiler handle memoization automatically.',
        },
    },
    create(context) {
        const { sourceCode } = context;
        const customHooks = new Map();

        function getCustomHook(node) {
            const fn = enclosingFunction(sourceCode, node);
            if (!fn || !hookName.test(functionName(fn) ?? '')) return undefined;
            if (!customHooks.has(fn)) customHooks.set(fn, { calls: [], hasOtherWork: false });
            return customHooks.get(fn);
        }

        function markJSX(node) {
            const hook = getCustomHook(node);
            if (hook) hook.hasOtherWork = true;
        }

        function reportHook(node, method) {
            context.report({ node, messageId: 'hook', data: { method } });
        }

        return {
            CallExpression(node) {
                const method = reactMethod(sourceCode, node.callee);
                if (method === 'memo') {
                    if (!wrapsExternalComponent(sourceCode, node.arguments[0])) {
                        context.report({ node, messageId: 'component' });
                    }
                    return;
                }

                const hook = getCustomHook(node);
                if (!memoMethods.has(method)) {
                    const calledName = method ?? methodName(node.callee);
                    if (hook && !memoMethods.has(calledName) && hookName.test(calledName ?? '')) {
                        hook.hasOtherWork = true;
                    }
                    return;
                }

                if (hook) {
                    hook.calls.push({ node, method });
                    return;
                }

                const fn = enclosingFunction(sourceCode, node);
                const name = fn && functionName(fn);
                if (fn && (!name || /^[A-Z]/.test(name))) reportHook(node, method);
            },
            JSXElement: markJSX,
            JSXFragment: markJSX,
            'Program:exit'() {
                // A custom hook dedicated to memoization is outside this warning's scope.
                for (const { calls, hasOtherWork } of customHooks.values()) {
                    if (hasOtherWork) {
                        for (const { node, method } of calls) reportHook(node, method);
                    }
                }
            },
        };
    },
};
