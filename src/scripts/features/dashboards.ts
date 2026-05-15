import { onSettingsLoad } from '../utils/onsettingsload.ts'
import { storage } from '../storage.ts'

import type { Dashboards, DashboardWidget } from '../../types/sync.ts'

type DashboardsUpdate = {
    on?: boolean
    add?: { title: string; url: string }
    remove?: string
    move?: { id: string; x: number; y: number }
    resize?: { id: string; width: number; height: number }
    zoom?: { id: string; zoom: number }
    collapse?: { id: string; collapsed: boolean }
    enabled?: { id: string; enabled: boolean }
    scheduleEnabled?: boolean
    startTime?: string
    endTime?: string
}

const dashboardsContainer = document.getElementById('dashboards_container') as HTMLDivElement

export function dashboards(init?: Dashboards, update?: DashboardsUpdate): void {
    if (update) {
        updateDashboards(update)
        return
    }

    if (init) {
        onSettingsLoad(() => {
            initDashboards(init)
        })
    }
}

function initDashboards(init: Dashboards): void {
    const isVisible = shouldShow(init)
    handleToggle(isVisible)
    renderWidgets(init.widgets)
    renderSettingsList(init.widgets)

    if (init.scheduleEnabled) {
        setInterval(() => {
            const currentVisible = shouldShow(init)
            handleToggle(currentVisible)
        }, 60000) // check every minute
    }
}

function shouldShow(dashboards: Dashboards): boolean {
    if (!dashboards.on) return false
    if (!dashboards.scheduleEnabled) return true

    const now = new Date()
    const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

    if (dashboards.startTime <= dashboards.endTime) {
        return currentTime >= dashboards.startTime && currentTime <= dashboards.endTime
    } else {
        // Over midnight
        return currentTime >= dashboards.startTime || currentTime <= dashboards.endTime
    }
}

function handleToggle(state: boolean): void {
    dashboardsContainer?.classList.toggle('hidden', !state)
}

function renderWidgets(widgets: DashboardWidget[]): void {
    if (!dashboardsContainer) return
    dashboardsContainer.innerHTML = ''

    for (const widget of widgets) {
        if (widget.enabled === false) continue
        const card = createWidgetCard(widget)
        dashboardsContainer.appendChild(card)
    }
}

function applyZoom(iframe: HTMLIFrameElement, zoom: number): void {
    const scale = zoom / 100
    iframe.style.transform = `scale(${scale})`
    iframe.style.transformOrigin = 'top left'
    iframe.style.width = `${100 / scale}%`
    iframe.style.height = `${100 / scale}%`
}

function createWidgetCard(widget: DashboardWidget): HTMLDivElement {
    const card = document.createElement('div')
    card.className = 'dashboard-widget'
    card.dataset.id = widget.id
    card.style.left = `${widget.x}px`
    card.style.top = `${widget.y}px`
    card.style.width = `${widget.width}px`
    card.style.height = `${widget.height}px`

    const zoom = widget.zoom || 100
    const collapsed = widget.collapsed || false

    if (collapsed) {
        card.classList.add('collapsed')
    }

    // Extract domain for display
    let hostname = ''
    try {
        hostname = new URL(widget.url).hostname
    } catch {
        hostname = widget.url
    }

    // Titlebar
    const titlebar = document.createElement('div')
    titlebar.className = 'dashboard-titlebar'
    titlebar.innerHTML = `
        <div class="dashboard-dots">
            <span class="dot dot-red"></span>
            <span class="dot dot-yellow"></span>
            <span class="dot dot-green"></span>
        </div>
        <span class="dashboard-url-bar">${escapeHtml(hostname)}</span>
        <div class="dashboard-zoom-controls">
            <button class="dashboard-zoom-btn zoom-out" title="Zoom out">−</button>
            <span class="dashboard-zoom-level">${zoom}%</span>
            <button class="dashboard-zoom-btn zoom-in" title="Zoom in">+</button>
        </div>
        <button class="dashboard-collapse-btn" title="Collapse/Expand">
            <span class="collapse-icon">${collapsed ? '▼' : '▲'}</span>
        </button>
        <button class="dashboard-close" data-id="${widget.id}" title="Remove widget">✕</button>
    `

    // Close button
    const closeBtn = titlebar.querySelector('.dashboard-close') as HTMLButtonElement
    closeBtn?.addEventListener('click', (e) => {
        e.stopPropagation()
        updateDashboards({ remove: widget.id })
    })

    // Collapse button
    const collapseBtn = titlebar.querySelector('.dashboard-collapse-btn') as HTMLButtonElement
    const collapseIcon = collapseBtn?.querySelector('.collapse-icon') as HTMLSpanElement
    collapseBtn?.addEventListener('click', (e) => {
        e.stopPropagation()
        const isCollapsed = card.classList.toggle('collapsed')
        collapseIcon.textContent = isCollapsed ? '▼' : '▲'
        updateDashboards({ collapse: { id: widget.id, collapsed: isCollapsed } })
    })

    // Iframe container
    const iframeWrap = document.createElement('div')
    iframeWrap.className = 'dashboard-iframe-wrap'

    const iframe = document.createElement('iframe')
    iframe.src = widget.url
    iframe.className = 'dashboard-iframe'
    iframe.setAttribute('loading', 'lazy')
    iframe.setAttribute('referrerpolicy', 'no-referrer')
    iframe.setAttribute('allow', 'fullscreen')

    // Apply initial zoom
    applyZoom(iframe, zoom)

    // Error fallback
    iframe.addEventListener('error', () => {
        iframeWrap.innerHTML = `
            <div class="dashboard-error">
                <p>⚠️ Could not load</p>
                <a href="${escapeHtml(widget.url)}" target="_blank" rel="noreferrer noopener">Open in new tab</a>
            </div>
        `
    })

    iframeWrap.appendChild(iframe)

    // Zoom controls
    const zoomOutBtn = titlebar.querySelector('.zoom-out') as HTMLButtonElement
    const zoomInBtn = titlebar.querySelector('.zoom-in') as HTMLButtonElement
    const zoomLabel = titlebar.querySelector('.dashboard-zoom-level') as HTMLSpanElement

    let currentZoom = zoom

    zoomOutBtn?.addEventListener('click', (e) => {
        e.stopPropagation()
        currentZoom = Math.max(25, currentZoom - 10)
        applyZoom(iframe, currentZoom)
        zoomLabel.textContent = `${currentZoom}%`
        updateDashboards({ zoom: { id: widget.id, zoom: currentZoom } })
    })

    zoomInBtn?.addEventListener('click', (e) => {
        e.stopPropagation()
        currentZoom = Math.min(200, currentZoom + 10)
        applyZoom(iframe, currentZoom)
        zoomLabel.textContent = `${currentZoom}%`
        updateDashboards({ zoom: { id: widget.id, zoom: currentZoom } })
    })

    // Resize handle
    const resizeHandle = document.createElement('div')
    resizeHandle.className = 'dashboard-resize-handle'

    card.appendChild(titlebar)
    card.appendChild(iframeWrap)
    card.appendChild(resizeHandle)

    // Make draggable via titlebar
    makeDraggable(card, widget.id, titlebar)

    // Make resizable via corner handle
    makeResizable(card, widget.id, resizeHandle, iframeWrap)

    return card
}

function makeDraggable(card: HTMLDivElement, id: string, titlebar: HTMLDivElement): void {
    let isDragging = false
    let startX = 0
    let startY = 0
    let origX = 0
    let origY = 0

    titlebar.addEventListener('pointerdown', (e: PointerEvent) => {
        const target = e.target as HTMLElement
        if (target.closest('.dashboard-close') || target.closest('.dashboard-zoom-controls') || target.closest('.dashboard-collapse-btn')) return

        isDragging = true
        startX = e.clientX
        startY = e.clientY
        origX = card.offsetLeft
        origY = card.offsetTop
        card.classList.add('dragging')
        card.style.zIndex = '1000'
        titlebar.setPointerCapture(e.pointerId)
        e.preventDefault()
    })

    titlebar.addEventListener('pointermove', (e: PointerEvent) => {
        if (!isDragging) return
        const newX = Math.max(0, origX + (e.clientX - startX))
        const newY = Math.max(0, origY + (e.clientY - startY))
        card.style.left = `${newX}px`
        card.style.top = `${newY}px`
    })

    titlebar.addEventListener('pointerup', (e: PointerEvent) => {
        if (!isDragging) return
        isDragging = false
        card.classList.remove('dragging')
        card.style.zIndex = ''
        titlebar.releasePointerCapture(e.pointerId)
        updateDashboards({ move: { id, x: card.offsetLeft, y: card.offsetTop } })
    })
}

function makeResizable(card: HTMLDivElement, id: string, handle: HTMLDivElement, iframeWrap: HTMLDivElement): void {
    let isResizing = false
    let startX = 0
    let startY = 0
    let origW = 0
    let origH = 0

    handle.addEventListener('pointerdown', (e: PointerEvent) => {
        isResizing = true
        startX = e.clientX
        startY = e.clientY
        origW = card.offsetWidth
        origH = card.offsetHeight
        card.classList.add('resizing')
        iframeWrap.style.pointerEvents = 'none'
        handle.setPointerCapture(e.pointerId)
        e.preventDefault()
        e.stopPropagation()
    })

    handle.addEventListener('pointermove', (e: PointerEvent) => {
        if (!isResizing) return
        const newW = Math.max(200, origW + (e.clientX - startX))
        const newH = Math.max(150, origH + (e.clientY - startY))
        card.style.width = `${newW}px`
        card.style.height = `${newH}px`
    })

    handle.addEventListener('pointerup', (e: PointerEvent) => {
        if (!isResizing) return
        isResizing = false
        card.classList.remove('resizing')
        iframeWrap.style.pointerEvents = ''
        handle.releasePointerCapture(e.pointerId)
        updateDashboards({ resize: { id, width: card.offsetWidth, height: card.offsetHeight } })
    })
}

function renderSettingsList(widgets: DashboardWidget[]): void {
    const list = document.getElementById('dashboards_list')
    if (!list) return
    list.innerHTML = ''

    if (widgets.length === 0) {
        const empty = document.createElement('p')
        empty.className = 'dashboard-empty-msg'
        empty.textContent = 'No dashboards added yet.'
        list.appendChild(empty)
        return
    }

    for (const widget of widgets) {
        const item = document.createElement('div')
        item.className = 'dashboard-settings-item wrapper'
        item.innerHTML = `
            <span class="dashboard-settings-label">
                <strong>${escapeHtml(widget.title)}</strong>
                <small>${escapeHtml(truncateUrl(widget.url))}</small>
            </span>
            <div style="display: flex; align-items: center; gap: 10px;">
                <input type="checkbox" class="switch dashboard-widget-toggle" ${widget.enabled !== false ? 'checked' : ''} data-id="${widget.id}" />
                <button class="param-btn btn-red dashboard-settings-delete" data-id="${widget.id}">✕</button>
            </div>
        `

        const toggle = item.querySelector('.dashboard-widget-toggle') as HTMLInputElement
        toggle?.addEventListener('change', () => {
            updateDashboards({ enabled: { id: widget.id, enabled: toggle.checked } })
        })

        const deleteBtn = item.querySelector('.dashboard-settings-delete') as HTMLButtonElement
        deleteBtn?.addEventListener('click', () => {
            updateDashboards({ remove: widget.id })
        })

        list.appendChild(item)
    }
}

async function updateDashboards(update: DashboardsUpdate): Promise<void> {
    const data = await storage.sync.get(['dashboards'])

    if (!data.dashboards) {
        data.dashboards = { on: false, widgets: [] }
    }

    if (update.on !== undefined) {
        data.dashboards.on = update.on
        handleToggle(update.on)
    }

    if (update.add) {
        const newWidget: DashboardWidget = {
            id: crypto.randomUUID(),
            title: update.add.title,
            url: update.add.url,
            x: 20 + (data.dashboards.widgets.length * 40),
            y: 20 + (data.dashboards.widgets.length * 40),
            width: 420,
            height: 320,
            zoom: 70,
            collapsed: false,
            enabled: true,
        }
        data.dashboards.widgets.push(newWidget)
    }

    if (update.remove) {
        data.dashboards.widgets = data.dashboards.widgets.filter((w) => w.id !== update.remove)
    }

    if (update.move) {
        const widget = data.dashboards.widgets.find((w) => w.id === update.move!.id)
        if (widget) {
            widget.x = update.move.x
            widget.y = update.move.y
        }
    }

    if (update.resize) {
        const widget = data.dashboards.widgets.find((w) => w.id === update.resize!.id)
        if (widget) {
            widget.width = update.resize.width
            widget.height = update.resize.height
        }
    }

    if (update.zoom) {
        const widget = data.dashboards.widgets.find((w) => w.id === update.zoom!.id)
        if (widget) {
            widget.zoom = update.zoom.zoom
        }
    }

    if (update.collapse) {
        const widget = data.dashboards.widgets.find((w) => w.id === update.collapse!.id)
        if (widget) {
            widget.collapsed = update.collapse.collapsed
        }
    }

    if (update.enabled) {
        const widget = data.dashboards.widgets.find((w) => w.id === update.enabled!.id)
        if (widget) {
            widget.enabled = update.enabled.enabled
        }
    }

    if (update.scheduleEnabled !== undefined) {
        data.dashboards.scheduleEnabled = update.scheduleEnabled
    }

    if (update.startTime !== undefined) {
        data.dashboards.startTime = update.startTime
    }

    if (update.endTime !== undefined) {
        data.dashboards.endTime = update.endTime
    }

    await storage.sync.set({ dashboards: data.dashboards })

    // Only re-render for structural changes or schedule changes that might affect visibility
    if (update.add || update.remove || update.on !== undefined || update.enabled !== undefined || update.scheduleEnabled !== undefined || update.startTime !== undefined || update.endTime !== undefined) {
        const isVisible = shouldShow(data.dashboards)
        handleToggle(isVisible)
        renderWidgets(data.dashboards.widgets)
        renderSettingsList(data.dashboards.widgets)
    }
}

function escapeHtml(str: string): string {
    const div = document.createElement('div')
    div.textContent = str
    return div.innerHTML
}

function truncateUrl(url: string): string {
    try {
        const parsed = new URL(url)
        const path = parsed.pathname.length > 20 ? parsed.pathname.slice(0, 20) + '...' : parsed.pathname
        return parsed.hostname + path
    } catch {
        return url.length > 40 ? url.slice(0, 40) + '...' : url
    }
}
