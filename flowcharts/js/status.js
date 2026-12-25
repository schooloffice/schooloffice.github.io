(function () {
  'use strict';

  function createStatusController({ dirtyDotEl } = {}) {
    let dirty = false;

    function setDirty(flag) {
      dirty = !!flag;
      if (dirtyDotEl) dirtyDotEl.style.opacity = flag ? '1' : '0';
      window.OfficeUI?.setSaveState(dirty);
    }

    function flashSavedBadge() {
      window.OfficeUI?.setSaveState(dirty, { saved: true });
    }

    return {
      flashSavedBadge,
      setDirty,
      isDirty: () => dirty,
    };
  }

  window.FlowchartsStatus = {
    createStatusController,
  };
}());
