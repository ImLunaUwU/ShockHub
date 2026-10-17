// Reusable shocker picker: checkbox chips grouped by provider/hub with All / None / Invert.
// emptyMeansAll: an empty selection targets every shocker (integrations); otherwise empty = none.
(function () {
  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function groupLabel(s, provider) {
    const p = provider === 'pishock' ? 'PiShock' : 'OpenShock';
    return s.hub ? `${p} · ${s.hub}` : p;
  }

  function create(container, opts = {}) {
    const state = {
      shockers: [],
      provider: opts.provider || 'openshock',
      selected: new Set(Array.isArray(opts.selected) ? opts.selected : []),
      emptyMeansAll: opts.emptyMeansAll !== false,
      onChange: typeof opts.onChange === 'function' ? opts.onChange : () => {}
    };
    container.classList.add('shocker-picker');

    function summary() {
      const total = state.shockers.length;
      const n = state.shockers.filter((s) => state.selected.has(s.id)).length;
      if (!total) return 'No shockers found';
      if (n === 0) {
        if (state.emptyMeansAll && state.selected.size === 0) return `All shockers (${total})`;
        return state.emptyMeansAll ? 'None — this will not fire' : 'None selected';
      }
      if (n === total) return `All ${total} selected`;
      return `${n} of ${total} selected`;
    }

    function emit() {
      // Only emit ids that exist plus unknown saved ids (kept so offline shockers aren't lost).
      state.onChange(Array.from(state.selected));
      render();
    }

    function render() {
      const groups = new Map();
      state.shockers.forEach((s) => {
        const g = groupLabel(s, state.provider);
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(s);
      });
      const n = state.shockers.filter((s) => state.selected.has(s.id)).length;
      const allState = n === 0 && state.emptyMeansAll && state.selected.size === 0;
      container.innerHTML = `
        <div class="sp-toolbar">
          <span class="sp-summary${allState ? ' sp-all' : ''}">${esc(summary())}</span>
          <span class="sp-actions">
            <button type="button" class="secondary sp-btn" data-sp="all">All</button>
            <button type="button" class="secondary sp-btn" data-sp="none">None</button>
            <button type="button" class="secondary sp-btn" data-sp="invert">Invert</button>
          </span>
        </div>
        ${Array.from(groups.entries()).map(([label, list]) => `
          <div class="sp-group">
            <div class="sp-group-label">${esc(label)}</div>
            <div class="sp-chips">
              ${list.map((s) => `
                <label class="sp-chip${state.selected.has(s.id) ? ' on' : ''}${allState ? ' implied' : ''}">
                  <input type="checkbox" data-id="${esc(s.id)}" ${state.selected.has(s.id) ? 'checked' : ''}>
                  <span>${esc(s.name)}</span>
                </label>`).join('')}
            </div>
          </div>`).join('')}
      `;
      container.querySelectorAll('input[data-id]').forEach((cb) => {
        cb.onchange = () => {
          state.selected.delete('__none__');
          cb.checked ? state.selected.add(cb.dataset.id) : state.selected.delete(cb.dataset.id);
          emit();
        };
      });
      container.querySelectorAll('[data-sp]').forEach((btn) => {
        btn.onclick = () => {
          const ids = state.shockers.map((s) => s.id);
          const mode = btn.dataset.sp;
          if (mode === 'all') state.selected = state.emptyMeansAll ? new Set() : new Set(ids);
          else if (mode === 'none') {
            // For integrations empty = all, so "None" stores an explicit sentinel that matches nothing.
            state.selected = state.emptyMeansAll ? new Set(['__none__']) : new Set();
          } else {
            const cur = state.selected.size === 0 && state.emptyMeansAll ? new Set(ids) : state.selected;
            const next = ids.filter((id) => !cur.has(id));
            state.selected = new Set(next.length || !state.emptyMeansAll ? next : ['__none__']);
          }
          emit();
        };
      });
    }

    const api = {
      setShockers(list, provider) {
        state.shockers = Array.isArray(list) ? list : [];
        if (provider) state.provider = provider;
        render();
      },
      setSelected(ids) {
        state.selected = new Set(Array.isArray(ids) ? ids : []);
        render();
      },
      getSelected: () => Array.from(state.selected),
      render
    };
    render();
    return api;
  }

  window.ShockerPicker = { create, NONE: '__none__' };
})();
