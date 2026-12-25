(function () {
  'use strict';

  function hasProjectContent(project) {
    return (project?.shapes?.length || 0) > 0
      || (project?.connections?.length || 0) > 0
      || !!String(project?.diagramTitle || '').trim();
  }

  function createAutosaveController({
    storageKey,
    collectProjectData,
    parseProject,
    onRestoreDraft,
  } = {}) {
    const draftStore = window.OfficeStorage.createDraftStore({
      app: 'flowcharts',
      key: 'flowcharts',
      legacyKeys: [storageKey],
      describe: payload => payload?.project?.diagramTitle || 'Схема без назви',
      isEmpty: payload => !!payload?.project && !hasProjectContent(payload.project),
      decodeLegacy(value) {
        if (!value?.project) return null;
        const savedAt = Date.parse(value.savedAt) || 0;
        return {
          schemaVersion: 1,
          savedAt,
          revision: savedAt * 1000,
          payload: value
        };
      }
    });
    let autosaveRaf = 0;

    function clear() {
      return draftStore.clear();
    }

    async function persist() {
      const project = collectProjectData?.();
      return draftStore.save({
        savedAt: new Date().toISOString(),
        project
      });
    }

    function schedule() {
      if (autosaveRaf) return;
      autosaveRaf = requestAnimationFrame(() => {
        autosaveRaf = 0;
        persist().catch(() => {});
      });
    }

    async function readDraft() {
      const draft = await draftStore.load();
      if (!draft || typeof draft !== 'object' || !draft.project) return null;
      const parsedProject = parseProject ? parseProject(draft.project) : draft.project;
      if (!hasProjectContent(parsedProject)) return null;
      return {
        savedAt: draft.savedAt || null,
        project: parsedProject,
      };
    }

    // Згоду вже дано у вікні вибору чернетки (office-storage.js) або це оновлена сторінка.
    async function restore() {
      let draft;
      try {
        draft = await readDraft();
      } catch {
        return;
      }
      if (!draft) return;
      if (hasProjectContent(collectProjectData?.())) {
        // На екрані вже інша схема: чернетка лишається як була, а вона отримує власну.
        await draftStore.startNew();
        await persist();
        return;
      }
      onRestoreDraft?.(draft.project);
    }

    return {
      clear,
      flush: () => draftStore.flush(),
      persist,
      readDraft,
      restore,
      schedule,
    };
  }

  window.FlowchartsAutosave = {
    createAutosaveController,
  };
}());
