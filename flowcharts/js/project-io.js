(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }
  root.FlowchartsProjectIO = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Вміст файлу — JSON. Старі проєкти з розширенням .json відкриваються так само.
  const PROJECT_EXT = 'artflow';
  const PROJECT_ACCEPT = `.${PROJECT_EXT},.json,application/json`;

  function createProjectBridge(ctx) {
    const {
      core,
      state,
      projectFileInput,
      svgExporter,
      saveTitleModal,
      saveTitleInput,
      saveWithTitleBtn,
      saveWithoutTitleBtn,
      closeSaveTitleBtn,
      titleInput,
      saveButton,
      newProjectButton,
      saveProjectButton,
      openProjectButton,
      collectProjectData,
      collectExportData,
      saveSnapshot,
      restoreSnapshot,
      setDirty,
      flashSavedBadge,
      showMessageModal,
      sanitizeFilename,
      openModal,
      closeModal,
      renderTitle,
    } = ctx;

    function downloadBlob(blob, name) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = name;
      link.href = url;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }

    function downloadProjectJson() {
      const project = collectProjectData();
      const filename = sanitizeFilename(state.diagramTitle || 'блок-схема');
      const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json;charset=utf-8' });
      downloadBlob(blob, `${filename}.${PROJECT_EXT}`);
      setDirty(false);
      flashSavedBadge();
    }

    function getImportErrorMessage(error) {
      if (error instanceof SyntaxError) {
        return 'Файл пошкоджено або це не проєкт Схем (.artflow), тому його не можна відкрити.';
      }

      const message = String(error?.message || '');
      if (message.includes('Too many shapes')) {
        return 'У файлі занадто багато блоків. Максимум 500.';
      }
      if (message.includes('Too many connections')) {
        return 'У файлі занадто багато стрілок. Максимум 1000.';
      }
      if (message.includes('Invalid project data')) {
        return 'Це не схоже на проєкт Схем (.artflow).';
      }

      return 'Не вдалося відкрити проєкт. Перевір файл .artflow.';
    }

    function importProjectData(rawProject) {
      const parsed = core?.parseProject ? core.parseProject(rawProject) : (typeof rawProject === 'string' ? JSON.parse(rawProject) : rawProject);
      saveSnapshot();
      restoreSnapshot(parsed);
      setDirty(false);
      flashSavedBadge();
      showMessageModal('Проєкт завантажено.');
    }

    function openProjectFilePicker() {
      if (window.OfficeShell?.openFilePicker?.(projectFileInput)) return;
      projectFileInput.value = '';
      projectFileInput.click();
    }

    function runOfficeCommand(command) {
      return window.OfficeShell?.runCommand?.(command) || false;
    }

    function registerShellCommands(commandMap) {
      return window.OfficeShell?.registerCommands?.('flowcharts', commandMap) ||
        window.OfficeUI?.registerCommands?.(commandMap, { source: 'flowcharts' });
    }

    async function exportPng(options = {}) {
      if (!svgExporter?.toPng) {
        showMessageModal('Експорт картинки не завантажився. Онови сторінку й спробуй ще раз.');
        return;
      }
      if (state.shapes.length === 0) {
        showMessageModal('Спочатку додай хоча б один блок.');
        return;
      }

      try {
        const data = collectExportData();
        const { blob } = await svgExporter.toPng(options.suppressTitle ? { ...data, diagramTitle: '' } : data);
        downloadBlob(blob, `${sanitizeFilename(state.diagramTitle || 'блок-схема')}.png`);
        setDirty(false);
        flashSavedBadge();
      } catch (error) {
        console.error(error);
        showMessageModal('Не вдалося зберегти картинку. Спробуй ще раз або експортуй схему у SVG.');
      }
    }

    function openSaveTitlePrompt() {
      if (!saveTitleModal) {
        exportPng();
        return;
      }
      if (saveTitleInput) {
        const current = (state.diagramTitle || titleInput?.value || '').trim();
        saveTitleInput.value = current;
      }
      openModal(saveTitleModal);
      setTimeout(() => saveTitleInput?.focus(), 40);
    }

    function bindProjectControls() {
      saveWithTitleBtn?.addEventListener('click', () => {
        const title = (saveTitleInput?.value || '').trim();
        if (!title) {
          showMessageModal('Введи назву або натисни "Експортувати без назви".');
          return;
        }
        state.diagramTitle = title;
        if (titleInput) titleInput.value = title;
        renderTitle();
        closeModal(saveTitleModal);
        exportPng();
      });

      saveWithoutTitleBtn?.addEventListener('click', () => {
        closeModal(saveTitleModal);
        exportPng({ suppressTitle: true });
      });

      closeSaveTitleBtn?.addEventListener('click', () => closeModal(saveTitleModal));

      saveButton?.addEventListener('click', openSaveTitlePrompt);
      newProjectButton?.addEventListener('click', () => ctx.clearButton?.click());
      saveProjectButton?.addEventListener('click', downloadProjectJson);
      openProjectButton?.addEventListener('click', openProjectFilePicker);
      projectFileInput.addEventListener('change', () => {
        const file = projectFileInput.files?.[0];
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) {
          showMessageModal('Файл занадто великий. Максимум 2 МБ.');
          projectFileInput.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          try {
            importProjectData(String(reader.result || ''));
          } catch (error) {
            console.error(error);
            showMessageModal(getImportErrorMessage(error));
          }
        };
        reader.onerror = () => {
          showMessageModal('Не вдалося прочитати файл проєкту.');
        };
        reader.readAsText(file, 'utf-8');
      });
    }

    return {
      downloadProjectJson,
      getImportErrorMessage,
      importProjectData,
      openProjectFilePicker,
      runOfficeCommand,
      registerShellCommands,
      exportPng,
      openSaveTitlePrompt,
      bindProjectControls
    };
  }

  return {
    PROJECT_ACCEPT,
    PROJECT_EXT,
    createProjectBridge
  };
}));
