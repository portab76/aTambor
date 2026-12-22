// ============================================================
// app-menu.js — Menú principal desplegable (botón 🎹 PianoRoll)
// Extraído de midiGrid.js para que otros módulos (recent-files)
// puedan importar closeAppMenu sin depender del entry point.
// ============================================================

// El menú vive en <body>, fuera de la barra: en pantallas estrechas la barra es
// una fila con scroll y Safari/Chrome de iPhone (WebKit) recortan y tapan lo que
// hay dentro aunque sea position:fixed. Se coloca bajo el botón al abrirlo.
function _detachMenu() {
    const menu = document.getElementById('appMenu');
    if (menu && menu.parentElement !== document.body) {
        document.body.appendChild(menu);
        menu.style.position = 'fixed';
    }
    return menu;
}
_detachMenu();

/** Coloca el menú bajo el botón 🎹; devuelve la altura máxima que cabe en pantalla. */
function _placeMenu(menu) {
    const r   = document.getElementById('appMenuBtn').getBoundingClientRect();
    const top = Math.round(r.bottom + 5);
    menu.style.top       = `${top}px`;
    menu.style.left      = `${Math.max(6, Math.round(r.left))}px`;
    menu.style.overflowY = 'auto';   // si no cabe entero (móvil apaisado), se desplaza
    return Math.max(120, Math.min(500, window.innerHeight - top - 8));
}

export function toggleAppMenu() {
    const menu  = _detachMenu();
    const arrow = document.getElementById('appMenuArrow');
    const open  = menu.style.maxHeight && menu.style.maxHeight !== '0px';
    menu.style.maxHeight  = open ? '0' : `${_placeMenu(menu)}px`;
    arrow.style.transform = open ? '' : 'rotate(180deg)';
}

export function closeAppMenu() {
    const menu  = document.getElementById('appMenu');
    const arrow = document.getElementById('appMenuArrow');
    if (menu)  menu.style.maxHeight  = '0';
    if (arrow) arrow.style.transform = '';
}

// Cerrar el menú al hacer click fuera de él
document.addEventListener('click', function (e) {
    const btn = document.getElementById('appMenuBtn');
    if (btn && !btn.contains(e.target) &&
        !document.getElementById('appMenu')?.contains(e.target)) {
        closeAppMenu();
    }
}, true);

// Al girar el móvil o cambiar el ancho de la ventana el botón se mueve: cerrar el
// menú. Solo si cambia el ancho (en iOS la barra de direcciones cambia el alto).
let _lastW = window.innerWidth;
window.addEventListener('resize', () => {
    if (window.innerWidth !== _lastW) { _lastW = window.innerWidth; closeAppMenu(); }
});
