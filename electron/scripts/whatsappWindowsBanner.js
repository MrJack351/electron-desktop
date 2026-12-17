'use strict';

(function register(root, createApi) {
    const api = createApi();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.whatsappWindowsBanner = api;
})(globalThis, function createApi() {
    const title = '获取 Windows 版 WhatsApp';
    const closeSelector = 'button[aria-label="关闭"], [role="button"][aria-label="关闭"], button [data-icon="x"], [role="button"] [data-icon="x"]';

    function isOfficialDownload(link) {
        let url;
        try { url = new URL(link.href); } catch { return false; }
        if (url.protocol !== 'https:' || url.username || url.password) return false;
        return (url.hostname === 'www.whatsapp.com' && /^\/download\/?$/.test(url.pathname))
            || (url.hostname === 'apps.microsoft.com' && /(?:^|\/)9nksqgp7f2nh(?:\/|$)/i.test(url.pathname));
    }

    function findBanner(link) {
        if (!link || link.textContent.trim() !== title || !isOfficialDownload(link)
            || !link.closest('#side') || link.closest('#main, #pane-side')) return null;
        let parent = link.parentElement;
        for (let depth = 0; parent && depth < 5; depth += 1, parent = parent.parentElement) {
            if (parent.id === 'side' || parent.id === 'app'
                || parent.querySelector('#main, #pane-side')) return null;
            if (parent.textContent.trim() !== title) continue;
            if (parent.querySelectorAll('a[href]').length !== 1) return null;
            if (parent.querySelectorAll(closeSelector).length !== 1) continue;
            return parent;
        }
        return null;
    }

    function findTextBanner(node) {
        if (!node || node.textContent.trim() !== title
            || !node.closest('#side') || node.closest('#main, #pane-side')) return null;
        let parent = node.parentElement;
        for (let depth = 0; parent && depth < 5; depth += 1, parent = parent.parentElement) {
            if (parent.id === 'side' || parent.id === 'app'
                || parent.querySelector('#main, #pane-side')) return null;
            if (parent.textContent.trim() !== title) continue;
            if (parent.querySelectorAll('a[href]').length !== 0) return null;
            if (parent.querySelectorAll(closeSelector).length !== 1) continue;
            if (parent.querySelectorAll('button, [role="button"], input, select').length !== 1) return null;
            return parent;
        }
        return null;
    }

    function start(document, Observer) {
        const hidden = new Map();
        function restore(banner, previous) {
            if (previous.value) banner.style.setProperty('display', previous.value, previous.priority);
            else banner.style.removeProperty('display');
        }
        function inspect(element) {
            if (!element || element.nodeType !== 1 || element.closest('#main, #pane-side')) return;
            const links = new Set();
            if (element.matches('a[href]')) links.add(element);
            element.querySelectorAll('a[href]').forEach((link) => links.add(link));
            const parentLink = element.closest('a[href]');
            if (parentLink) links.add(parentLink);
            let ancestor = element.parentElement;
            for (let depth = 0; ancestor && depth < 5 && ancestor.id !== 'side'
                && ancestor.id !== 'app'; depth += 1, ancestor = ancestor.parentElement) {
                if (ancestor.querySelector('#main, #pane-side')) break;
                ancestor.querySelectorAll('a[href]').forEach((link) => links.add(link));
            }
            for (const link of links) {
                const banner = findBanner(link);
                if (!banner || hidden.has(banner)) continue;
                hidden.set(banner, {
                    value: banner.style.getPropertyValue('display'),
                    priority: banner.style.getPropertyPriority('display'),
                });
                banner.style.setProperty('display', 'none', 'important');
            }
            const scope = element === document.body ? document.querySelector('#side') : element;
            if (!scope || (!scope.closest('#side') && !scope.querySelector('#side'))) return;
            const nodes = [scope, ...scope.querySelectorAll('span, div')];
            for (let parent = scope.parentElement, depth = 0; parent && depth < 5
                && parent.id !== 'side' && parent.id !== 'app'; parent = parent.parentElement, depth += 1) {
                if (parent.textContent.trim() !== title) break;
                nodes.push(parent, ...parent.querySelectorAll('span, div'));
            }
            for (const node of nodes) {
                if (node.textContent.trim() !== title) continue;
                const banner = findTextBanner(node);
                if (!banner || hidden.has(banner)) continue;
                hidden.set(banner, {
                    value: banner.style.getPropertyValue('display'),
                    priority: banner.style.getPropertyPriority('display'),
                    titleNode: node,
                });
                banner.style.setProperty('display', 'none', 'important');
            }
        }
        inspect(document.body);
        const observer = new Observer((mutations) => {
            for (const mutation of mutations) {
                const target = mutation.target?.nodeType === 1 ? mutation.target : mutation.target?.parentElement;
                if (target?.closest?.('#main, #pane-side')) continue;
                if (mutation.type === 'characterData' || mutation.type === 'attributes') inspect(target);
                for (const node of mutation.addedNodes || []) {
                    if (node.nodeType === 1) inspect(node);
                    else if (node.nodeType === 3) inspect(node.parentElement);
                }
            }
            for (const [banner, previous] of hidden) {
                const link = banner.querySelectorAll('a[href]')[0];
                const current = previous.titleNode ? findTextBanner(previous.titleNode) : findBanner(link);
                if (!banner.isConnected || current !== banner) {
                    restore(banner, previous);
                    hidden.delete(banner);
                }
            }
        });
        observer.observe(document.body, {
            childList: true, characterData: true, attributes: true,
            attributeFilter: ['href', 'aria-label', 'data-icon', 'role'], subtree: true,
        });
        return () => {
            observer.disconnect();
            for (const [banner, previous] of hidden) restore(banner, previous);
            hidden.clear();
        };
    }

    return { findBanner, start };
});
