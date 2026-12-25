(function () {
  'use strict';

  const themeToggle = document.getElementById('themeToggle');
  const themeIcon = themeToggle?.querySelector('i');
  if (!themeToggle || !themeIcon) return;

  if (localStorage.getItem('theme') === 'dark') {
    document.body.classList.add('dark-mode');
    themeIcon.classList.replace('oi-moon', 'oi-sun');
  }

  themeToggle.addEventListener('click', () => {
    const isDark = document.body.classList.toggle('dark-mode');
    themeIcon.classList.replace(isDark ? 'oi-moon' : 'oi-sun', isDark ? 'oi-sun' : 'oi-moon');
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
  });
}());
