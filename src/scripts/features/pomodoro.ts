import { turnRefreshButton } from '../shared/dom.ts'
import { displayInterface } from '../shared/display.ts'
import { onSettingsLoad } from '../utils/onsettingsload.ts'
import { tradThis } from '../utils/translations.ts'
import { tabTitle } from './others.ts'
import { storage } from '../storage.ts'
import { TAB_ID } from '../defaults.ts'

import type { PomodoroMode } from '../../types/shared.ts'
import type { Pomodoro } from '../../types/sync.ts'

type PomodoroUpdate = {
    on?: boolean
    end?: number
    mode?: PomodoroMode
    pause?: number
    focus?: boolean
    sound?: boolean
    volume?: number
    alarm?: string
    listen?: true
    timeFor?: Partial<Record<PomodoroMode, number>>
    history?: { endedAt: string; duration?: number }
    x?: number
    y?: number
    scale?: number
    pinned?: boolean
}

type PomodoroHistoryEntry = {
    endedAt: string
    duration?: number
}

let currentPomodoroData: Pomodoro

const pomodoroContainer = document.getElementById('pomodoro_container') as HTMLDivElement
const pomodoroStart = document.getElementById('pmdr_start') as HTMLButtonElement
const pomodoroPause = document.getElementById('pmdr_pause') as HTMLButtonElement
const pomodoroReset = document.getElementById('pmdr_reset') as HTMLButtonElement
const timerDom = document.getElementById('pmdr_timer') as HTMLSpanElement
const radioButtons = document.querySelectorAll('#pmdr_modes input[type="radio"]')
const focusButton = document.getElementById('pmdr-focus') as HTMLInputElement
const customMinutesInput = document.getElementById('pmdr_custom_minutes') as HTMLInputElement
let customInput: HTMLDivElement | null
let pmdrVisual: HTMLDivElement | null
let pmdrStatusText: HTMLSpanElement | null
let pmdrBar: SVGCircleElement | null

// to communicate with other tabs
const broadcast = new BroadcastChannel('bonjourr_pomodoro') as BroadcastChannel

let countdown: number
let timeModeTimeout: number
let tabTitleTimeout: number
const timeBeforeReset = 10000 // time before the timer resets after the end
const alarmAudio: HTMLAudioElement = new Audio()

const setModeButton = (value = '') => {
    return (document.getElementById(`pmdr-${value}`) as HTMLInputElement).checked = true
}

const getTimeForMode = (mode: PomodoroMode): number => {
    return currentPomodoroData.timeFor[mode]
}

export function pomodoro(init?: Pomodoro, update?: PomodoroUpdate): void {
    if (update) {
        updatePomodoro(update)
        return
    }

    if (init?.on) {
        initPomodoro(init)
        return
    }
    if (init) {
        onSettingsLoad(() => {
            initPomodoro(init)
        })
    }
}

let isPomodoroInitialized = false

function initPomodoro(init: Pomodoro): void {
    currentPomodoroData = init

    togglePomodoroFocus(init.focus && init.on)
    setModeButton(init.mode)
    handleToggle(init.on)
    initTimer(init)

    if (!isPomodoroInitialized) {
        displayInterface('pomodoro')
        listenToBroadcast()
        handleUserInput()
        isPomodoroInitialized = true
    } else {
        // Just update visual states that might have changed externally
        if (init.pinned) {
            pomodoroContainer.classList.add('pinned')
        } else {
            pomodoroContainer.classList.remove('pinned')
        }
        applyTransform(pomodoroContainer)
    }

    setPomodoroInfo(init.history)
}

// events
function handleUserInput(): void {
    // different modes
    radioButtons.forEach((btn) => {
        btn.addEventListener('change', (e) => {
            const newMode = (e.target as HTMLInputElement).value as PomodoroMode

            switchMode(newMode, true)

            broadcast.postMessage({
                type: 'switch-mode',
                mode: newMode,
            })
        })
    })

    pomodoroStart?.addEventListener('click', () => {
        if (currentPomodoroData.mode) {
            storage.sync.get().then((sync) => {
                startTimer(sync.pomodoro, true)
            })

            broadcast.postMessage({
                type: 'start-pomodoro',
                time: getTimeForMode(currentPomodoroData.mode),
            })
        }
    })

    pomodoroPause?.addEventListener('click', () => {
        pauseTimer()

        broadcast.postMessage({
            type: 'pause-pomodoro',
        })
    })

    pomodoroReset?.addEventListener('pointerdown', (e) => {
        resetTimer()

        broadcast.postMessage({
            type: 'reset-pomodoro',
        })

        turnRefreshButton(e, true)
    })

    customInput = document.getElementById('pmdr_custom_input') as HTMLDivElement
    pmdrVisual = document.getElementById('pmdr_visual') as HTMLDivElement
    pmdrStatusText = document.getElementById('pmdr_status_text') as HTMLSpanElement
    pmdrBar = document.querySelector('.pmdr_bar') as SVGCircleElement

    console.log('Pomodoro UI initialized', { pmdrVisual, pmdrStatusText, pmdrBar })

    // Set initial position if not set
    if (!currentPomodoroData.x && !currentPomodoroData.y) {
        requestAnimationFrame(() => {
            const rect = pomodoroContainer.getBoundingClientRect()
            currentPomodoroData.x = rect.left
            currentPomodoroData.y = rect.top
            applyTransform(pomodoroContainer)
        })
    } else {
        applyTransform(pomodoroContainer)
    }

    makeDraggable(pomodoroContainer)
    makeResizable(pomodoroContainer)

    const pinToggle = document.getElementById('pmdr_pin_toggle')
    if (pinToggle) {
        if (currentPomodoroData.pinned) {
            pomodoroContainer.classList.add('pinned')
        }
        pinToggle.addEventListener('click', (e) => {
            e.stopPropagation()
            currentPomodoroData.pinned = !currentPomodoroData.pinned
            pomodoroContainer.classList.toggle('pinned', currentPomodoroData.pinned)
            updatePomodoro({ pinned: currentPomodoroData.pinned })
        })
    }

    const focusToggleLabel = document.getElementById('focus-toggle') as HTMLLabelElement
    if (focusToggleLabel) {
        focusToggleLabel.addEventListener('click', (e) => {
            // Prevent event if clicking directly on input (unlikely as it's hidden)
            if (e.target === focusButton) return

            e.preventDefault()
            const newState = !focusButton.checked
            focusButton.checked = newState

            const positionalUpdates = togglePomodoroFocus(newState)
            updatePomodoro({ focus: newState, ...positionalUpdates })

            broadcast.postMessage({
                type: 'toggle-focus',
                focus: newState,
            })
        })
    }

    // Custom time input on the interface
    customMinutesInput?.addEventListener('change', () => {
        const minutes = Number(customMinutesInput.value)

        if (minutes >= 1 && minutes <= 999) {
            updatePomodoro({ timeFor: { custom: minutes } })
        }
    })

    // makes mode buttons and focus button accessible to keyboard inputs
    document.querySelectorAll<HTMLElement>('.pomodoro_mode, #focus-toggle').forEach((el) => {
        el.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.code === 'Space' || e.code === 'Enter') {
                const input = el.querySelector<HTMLInputElement>('input[type="radio"], input[type="checkbox"]')
                if (!input) return

                input.checked = !input.checked
                input.dispatchEvent(new Event('change', { bubbles: true }))

                e.preventDefault() // prevent page scroll on Space
            }
        })
    })
}

function listenToBroadcast(): void {
    // receiving data from other tabs

    broadcast.addEventListener('message', ({ data = {} }) => {
        if (data.type === 'start-pomodoro') {
            storage.sync.get().then((sync) => {
                startTimer(sync.pomodoro, true, data.time)
            })
        }
        if (data.type === 'switch-mode') {
            setModeButton(data.mode)
            switchMode(data.mode)
        }
        if (data.type === 'pause-pomodoro') {
            pauseTimer()
        }
        if (data.type === 'reset-pomodoro') {
            resetTimer()
        }
        if (data.type === 'toggle-focus') {
            const positionalUpdates = togglePomodoroFocus(data.focus)
            updatePomodoro({ focus: data.focus, ...positionalUpdates })
        }
    })
}

function switchMode(mode: PomodoroMode, animate?: boolean, init?: boolean): void {
    resetTimeouts()
    setModeGlider(mode, animate)
    stopTimer()
    insertTime(getTimeForMode(mode), false)

    // Show/hide custom time input
    toggleCustomInput(mode === 'custom')

    if (!init) {
        updatePomodoro({ mode: mode, end: 0, pause: 0 })
    }
}

function toggleCustomInput(show: boolean): void {
    if (customInput) {
        customInput.classList.toggle('hidden', !show)
    }
    if (show && customMinutesInput) {
        customMinutesInput.value = String(Math.round(getTimeForMode('custom') / 60))
    }
}

function resetTimeouts(): void {
    // if user interact with pomodoro before the end of the timeouts
    clearTimeout(tabTitleTimeout)
    clearTimeout(timeModeTimeout)
}

export function setModeGlider(mode?: PomodoroMode, animate?: boolean): void {
    const pomodoroModes = document.querySelector<HTMLElement>('#pmdr_modes')
    const allModes = pomodoroModes?.querySelectorAll<HTMLElement>('.pomodoro_mode')
    const activeMode = pomodoroModes?.querySelector<HTMLElement>('.pomodoro_mode.active')
    const nextMode = pomodoroModes?.querySelector<HTMLElement>(`#pmdr-${mode}`)?.parentElement
    const glider = pomodoroModes?.querySelector<HTMLSpanElement>('span.glider')

    allModes?.forEach((div) => {
        div.classList.remove('active')
    })

    if (!animate) {
        nextMode?.classList.add('active')
        return
    }

    if (nextMode && glider) {
        const fromLeft = activeMode?.offsetLeft ?? 0
        const fromWidth = activeMode?.offsetWidth ?? 100
        const toLeft = nextMode.offsetLeft
        const toWidth = nextMode.offsetWidth

        glider.style.opacity = '1'
        glider.style.left = `${fromLeft}px`
        glider.style.width = `${fromWidth}px`

        setTimeout(() => {
            glider.style.left = `${toLeft}px`
            glider.style.width = `${toWidth}px`
            glider.classList.add('gliding')
        }, 16)

        setTimeout(() => {
            glider.removeAttribute('style')
            glider.classList.remove('gliding')
            nextMode.classList.add('active')
        }, 200)
    }
}

function initTimer(pomodoro: Pomodoro): void {
    const isTimerRunning = pomodoro.end && Date.now() < pomodoro.end
    const isTimerDefaultStopped = !pomodoro.end || Date.now() > pomodoro.end

    if (isTimerRunning) {
        startTimer(pomodoro)
        return
    }

    if (isTimerDefaultStopped && pomodoro.mode) {
        switchMode(pomodoro.mode, false, true)
    }
}

// inspired by https://github.com/mohammedyh/pomodoro-timer cause logic is so good
function startTimer(pomodoro: Pomodoro, fromButton?: boolean, time?: number): void {
    fromButton ??= false

    stopTimer()
    resetTimeouts()

    const mode = pomodoro.mode ?? 'pomodoro'
    const defaultTime = time ?? getTimeForMode(mode)
    const wasPaused = pomodoro.pause !== 0
    const now = Date.now()

    let remaining = 0

    if (wasPaused) {
        remaining = pomodoro.end - pomodoro.pause
    }

    if (fromButton) {
        if (wasPaused) {
            const newEnd = now + remaining

            startCountdown(newEnd)

            updatePomodoro({
                end: newEnd,
                pause: 0,
            })
        } else {
            // the time at which the time will be over
            const end = now + defaultTime * 1000

            updatePomodoro({
                end: end,
                pause: 0,
            })

            startCountdown(end)
        }
    } else { // from refresh/new tab
        setModeGlider(pomodoro.mode)

        if (wasPaused) {
            insertTime(calculateSecondsLeft(now + remaining), false)
        } else {
            startCountdown(pomodoro.end)
        }
    }
}

function startCountdown(endtime: number): void {
    insertTime(calculateSecondsLeft(endtime))

    countdown = setInterval(() => {
        insertTime(calculateSecondsLeft(endtime))
    }, 100)

    toggleStartPause(true)
}

function pauseTimer(): void {
    stopTimer()

    updatePomodoro({
        pause: Date.now(),
    })
}

function toggleStartPause(started: boolean): void {
    if (!pomodoroContainer) return
    pomodoroContainer.classList.toggle('started', started)

    if (pmdrStatusText) {
        pmdrStatusText.textContent = started ? tradThis('PAUSE') : tradThis('START')
    }
}

function stopTimer(): void {
    clearInterval(countdown)
    toggleStartPause(false)
}

function resetTimer(): void {
    switchMode(currentPomodoroData.mode as PomodoroMode)
}

function calculateSecondsLeft(end: number): number {
    const secondsLeft = Math.round((end - Date.now()) / 1000)

    // time's up!
    if (secondsLeft <= 0) {
        stopTimer()
        ringTheAlarm()

        timeModeTimeout = setTimeout(() => {
            // resets the time mode to default
            switchMode(currentPomodoroData.mode as PomodoroMode)
        }, timeBeforeReset)

        return 0
    }

    return secondsLeft
}

function insertTime(seconds: number, timerIsStarted = true): void {
    if (!timerDom) {
        return
    }

    const minutes = Math.floor(seconds / 60)
    const secondsRemaining = seconds % 60
    const displayTime = `${minutes}:${secondsRemaining < 10 ? '0' : ''}${secondsRemaining}`

    if (timerDom.textContent !== displayTime) {
        timerDom.textContent = displayTime
    }

    updateProgressRing(seconds)
    handleTabTitle(displayTime, timerIsStarted)
}

function updateProgressRing(secondsLeft: number): void {
    if (!pmdrBar || !currentPomodoroData.mode) return

    const totalSeconds = getTimeForMode(currentPomodoroData.mode)
    const circumference = 282.7
    const percentage = Math.max(0, Math.min(1, secondsLeft / totalSeconds))
    const offset = circumference * (1 - percentage)

    pmdrBar.style.strokeDashoffset = offset.toString()

    if (secondsLeft <= 0 && pmdrStatusText) {
        pmdrStatusText.textContent = tradThis('RESTART')
    }
}

function handleTabTitle(displayTime: string, timerIsStarted: boolean): void {
    const originalTitle = document.title
    const match = originalTitle.match(/\| (.*)/)
    const afterPipe = match?.[1] ?? originalTitle

    let newTitle: string

    if (displayTime !== '0:00') {
        newTitle = timerIsStarted ? `${displayTime} | ${afterPipe}` : afterPipe
    } else {
        const timesUpString = tradThis("Time's up!")
        newTitle = `${timesUpString} | ${afterPipe}`

        tabTitleTimeout = setTimeout(() => {
            tabTitle(afterPipe) // resets to the original tab title
        }, timeBeforeReset)
    }

    tabTitle(newTitle)
}

function handleToggle(state: boolean): void {
    pomodoroContainer?.classList.toggle('hidden', !state)
}

export function togglePomodoroFocus(focus: boolean): PomodoroUpdate {
    const enablingFocus = focus && !currentPomodoroData.focus
    const disablingFocus = !focus && currentPomodoroData.focus
    let positionalUpdates: PomodoroUpdate = {}

    focusButton.checked = focus
    currentPomodoroData.focus = focus

    pomodoroContainer.classList.toggle('onFocus', focus)
    pomodoroContainer.classList.toggle('outOfFocus', !focus)
    document.body.classList.toggle('pomodoro-focus', focus)

    if (enablingFocus) {
        // Synchronously calculate center based on new dimensions
        const rect = pomodoroContainer.getBoundingClientRect()
        const centerX = (window.innerWidth - rect.width) / 2
        const centerY = (window.innerHeight - rect.height) / 2

        currentPomodoroData.x = centerX
        currentPomodoroData.y = centerY
        currentPomodoroData.scale = 1 // Reset scale for optimal focus size

        // We only apply transform here. The caller will save to storage.
        positionalUpdates = {
            x: centerX,
            y: centerY,
            scale: 1
        }
        applyTransform(pomodoroContainer)
    } else if (disablingFocus) {
        // Snap to upper left corner when turning off focus mode
        currentPomodoroData.x = 20
        currentPomodoroData.y = 30
        currentPomodoroData.scale = 1

        positionalUpdates = {
            x: 20,
            y: 20,
            scale: 1
        }
        applyTransform(pomodoroContainer)
    } else {
        if (currentPomodoroData.x !== undefined && currentPomodoroData.y !== undefined) {
            applyTransform(pomodoroContainer)
        }
    }

    return positionalUpdates
}


function ringTheAlarm(): void {
    // only triggers on the last active tab
    const lastTab = localStorage.getItem('lastActiveTab')
    const willRingAndSave = lastTab === TAB_ID

    if (willRingAndSave) {
        if (currentPomodoroData.sound) {
            playSound()
        }

        // if pomodoro ends, registers new session
        if (currentPomodoroData.mode === 'pomodoro') {
            updatePomodoro({
                history: {
                    endedAt: Date.now().toString(),
                },
            })
        }
    } else {
        console.info("Alarm is ringing, but this isn't the active tab.", {
            lastTab,
            TAB_ID,
        })
    }
}

function playSound(): void {
    const filename = currentPomodoroData.alarm || 'marimba'
    const volume = currentPomodoroData.volume ?? .7

    alarmAudio.src = `src/assets/sounds/${filename}.mp3`
    alarmAudio.volume = volume
    alarmAudio.play()
}

function setPomodoroInfo(history: PomodoroHistoryEntry[]): void {
    const now = new Date()

    let pomsToday = 0
    let pomsWeek = 0
    let pomsMonth = 0

    // Get start of today, week, and month
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())

    // Monday as first day of week
    const startOfWeek = new Date(now)
    const day = (now.getDay() + 6) % 7
    startOfWeek.setDate(now.getDate() - day)
    startOfWeek.setHours(0, 0, 0, 0)

    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)

    for (const entry of history) {
        const endedAt = new Date(Number(entry.endedAt))

        if (endedAt >= startOfToday) pomsToday++
        if (endedAt >= startOfWeek) pomsWeek++
        if (endedAt >= startOfMonth) pomsMonth++
    } // Update the DOM

    ; (document.getElementById('poms-today') as HTMLSpanElement).textContent = pomsToday.toString()
        ; (document.getElementById('poms-week') as HTMLSpanElement).textContent = pomsWeek.toString()
        ; (document.getElementById('poms-month') as HTMLSpanElement).textContent = pomsMonth.toString()
}

async function updatePomodoro(update: PomodoroUpdate): Promise<void> {
    const data = await storage.sync.get(['pomodoro'])

    if (update.listen) {
        playSound()
        return
    }

    if (update.on !== undefined) {
        data.pomodoro.on = update.on
    }

    if (update.sound !== undefined) {
        data.pomodoro.sound = update.sound
    }

    if (update.alarm) {
        data.pomodoro.alarm = update.alarm
    }

    if (update.volume) {
        data.pomodoro.volume = update.volume
    }

    if (update.end !== undefined) {
        data.pomodoro.end = update.end
    }

    if (update.mode) {
        data.pomodoro.mode = update.mode
    }

    if (update.pause !== undefined) {
        data.pomodoro.pause = update.pause
    }

    if (update.focus !== undefined) {
        data.pomodoro.focus = update.focus
    }

    if (update.history !== undefined) {
        data.pomodoro.history.push({
            endedAt: update.history.endedAt,
            duration: data.pomodoro.timeFor['pomodoro'],
        })
    }

    if (update.x !== undefined) {
        data.pomodoro.x = update.x
    }
    if (update.y !== undefined) {
        data.pomodoro.y = update.y
    }
    if (update.scale !== undefined) {
        data.pomodoro.scale = update.scale
    }

    // the time defined by the user for each mode (pomodoro, break...)
    if (update.timeFor) {
        const { timeFor } = update

        for (const mode of Object.keys(timeFor) as PomodoroMode[]) {
            const value = timeFor[mode]

            if (value !== undefined) {
                data.pomodoro.timeFor[mode] = value * 60
            }
        }
    }

    await storage.sync.set({ pomodoro: data.pomodoro })

    currentPomodoroData = data.pomodoro

    // known flaw: sessions are only up to date on the ringing tab
    setPomodoroInfo(data.pomodoro.history)

    if (update.timeFor) {
        resetTimer()
    }
}
function applyTransform(el: HTMLElement): void {
    const x = currentPomodoroData.x || 0
    const y = currentPomodoroData.y || 0
    const s = currentPomodoroData.scale || 1
    el.style.position = 'fixed'
    el.style.left = '0'
    el.style.top = '0'
    el.style.margin = '0'
    el.style.transformOrigin = 'top left'
    el.style.transform = `translate(${x}px, ${y}px) scale(${s})`
}

function handleTimerClick() {
    console.log('Pomodoro click triggered')
    const isStarted = pomodoroContainer.classList.contains('started')
    const timerText = timerDom.textContent || ''
    const isFinished = timerText === '0:00' || timerText === tradThis("Time's up!")

    if (isFinished) {
        resetTimer()
        broadcast.postMessage({ type: 'reset-pomodoro' })
    } else if (isStarted) {
        pauseTimer()
        broadcast.postMessage({ type: 'pause-pomodoro' })
    } else {
        storage.sync.get().then((sync) => {
            startTimer(sync.pomodoro, true)
        })
        broadcast.postMessage({
            type: 'start-pomodoro',
            time: getTimeForMode(currentPomodoroData.mode as PomodoroMode),
        })
    }
}

function makeDraggable(el: HTMLElement): void {
    let isDragging = false
    let startX = 0
    let startY = 0
    let origX = 0
    let origY = 0
    let hasMoved = false

    el.addEventListener('pointerdown', (e: PointerEvent) => {
        if (currentPomodoroData.pinned) return
        const target = e.target as HTMLElement
        if (target.closest('input') || target.closest('fieldset') || target.closest('.pmdr-resize-handle') || target.closest('#focus-toggle') || target.closest('#pmdr_pin_toggle')) return

        isDragging = true
        hasMoved = false
        startX = e.clientX
        startY = e.clientY
        origX = currentPomodoroData.x || 0
        origY = currentPomodoroData.y || 0

        el.setPointerCapture(e.pointerId)
    })

    el.addEventListener('pointermove', (e: PointerEvent) => {
        if (!isDragging) return
        const dx = e.clientX - startX
        const dy = e.clientY - startY

        if (!hasMoved && Math.abs(dx) < 8 && Math.abs(dy) < 8) return

        if (!hasMoved) {
            hasMoved = true
            el.style.transition = 'none'
        }

        currentPomodoroData.x = origX + dx
        currentPomodoroData.y = origY + dy
        applyTransform(el)
    })

    el.addEventListener('pointerup', (e: PointerEvent) => {
        if (!isDragging) return
        isDragging = false
        el.releasePointerCapture(e.pointerId)
        el.style.transition = ''

        const dx = e.clientX - startX
        const dy = e.clientY - startY
        const wasAttemptedDrag = Math.abs(dx) >= 8 || Math.abs(dy) >= 8

        if (hasMoved) {
            updatePomodoro({ x: currentPomodoroData.x, y: currentPomodoroData.y })
        } else if (!wasAttemptedDrag) {
            // STATIONARY CLICK
            const target = e.target as HTMLElement
            if (target.closest('input') || target.closest('fieldset') || target.closest('#focus-toggle')) return

            handleTimerClick()
        }
    })

    // Native click listener for when it's pinned (since pointerdown is ignored)
    el.addEventListener('click', (e: MouseEvent) => {
        if (!currentPomodoroData.pinned) return
        const target = e.target as HTMLElement
        if (target.closest('input') || target.closest('fieldset') || target.closest('#focus-toggle') || target.closest('#pmdr_pin_toggle')) return

        handleTimerClick()
    })
}

function makeResizable(el: HTMLElement): void {
    const handle = el.querySelector('.pmdr-resize-handle') as HTMLElement
    if (!handle) return

    let isResizing = false
    let startX = 0
    let startScale = 1

    handle.addEventListener('pointerdown', (e: PointerEvent) => {
        if (currentPomodoroData.pinned) return
        isResizing = true
        startX = e.clientX
        startScale = currentPomodoroData.scale || 1
        handle.setPointerCapture(e.pointerId)
        e.stopPropagation()
        e.preventDefault()
    })

    handle.addEventListener('pointermove', (e: PointerEvent) => {
        if (!isResizing) return
        const dx = e.clientX - startX
        const newScale = Math.max(0.4, Math.min(3, startScale + (dx / 300)))
        currentPomodoroData.scale = newScale
        applyTransform(el)
    })

    handle.addEventListener('pointerup', (e: PointerEvent) => {
        if (!isResizing) return
        isResizing = false
        handle.releasePointerCapture(e.pointerId)
        updatePomodoro({ scale: currentPomodoroData.scale })
    })
}

