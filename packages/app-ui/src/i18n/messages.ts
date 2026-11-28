import type { Locale, ResourceProfile } from "@gaolda/contracts";

export interface Messages {
  topbar: {
    modeTablistLabel: string;
    ideTab: string;
    agentsTab: string;
    activeRepositoryLabel: string;
    noRepositoryOption: string;
    toggleSidebar: string;
    openSettings: string;
    openSettingsTooltip: string;
  };
  activityBar: {
    navLabel: string;
    ideExplorer: string;
    agentsChat: string;
    telemetryShield: string;
    settings: string;
  };
  statusBar: {
    regionLabel: string;
    idePrefix: string;
    states: {
      ready: string;
      booting: string;
      stopping: string;
      hibernated: string;
    };
    hibernateQuick: string;
    probingHardware: string;
    offlineBadge: string;
    offlineTooltip: string;
    hardwareTooltip: string;
    localeTooltip: string;
    localeBadge: string;
  };
  ide: {
    explorerHeading: string;
    explorerRegionLabel: string;
    emptyCanvasLabel: string;
    noFolderOpened: string;
    openFolder: string;
    enterPath: string;
    repoPathLabel: string;
    repoPathPlaceholder: string;
    displayNameLabel: string;
    displayNamePlaceholder: string;
    registerButton: string;
    cancelButton: string;
    invalidPathError: string;
    emptySubtitle: string;
    shortcutAgents: string;
    shortcutSettings: string;
    shortcutOpenFolder: string;
    hibernatedLabel: string;
    hibernatedTitle: string;
    hibernatedBodyPrefix: string;
    wakeIde: string;
    backToAgents: string;
    workspaceLabel: string;
    iframeTitle: string;
    hibernateIde: string;
    hydrationLabel: string;
    bootFailedTitle: string;
    hydratingPrefix: string;
    startingBackend: string;
    retryBoot: string;
  };
  agents: {
    regionLabel: string;
    sidebarLabel: string;
    repositoriesHeading: string;
    addRepository: string;
    enterPath: string;
    repoPathLabel: string;
    repoPathPlaceholder: string;
    displayNameLabel: string;
    displayNamePlaceholder: string;
    registerButton: string;
    cancelButton: string;
    invalidPathError: string;
    emptyRepositories: string;
    selectRepo: string;
    openInIde: string;
    removeRepo: string;
    hibernateIde: string;
    noActiveWorkspace: string;
    worktreeLabel: string;
    streamHeading: string;
    streamSummary: string;
    streamWorkspaceLabel: string;
    streamIdeLabel: string;
    streamHardwareLabel: string;
    streamNote: string;
    streamPromptQueuedPrefix: string;
    streamPromptMilestoneNote: string;
    composerLabel: string;
    composerPlaceholder: string;
    sendButton: string;
    modelChipPrefix: string;
    modelPopoverLabel: string;
    modelPopoverProfileLabel: string;
    modelPopoverMemoryLabel: string;
    modelPopoverOfflineActive: string;
    manageModelsAction: string;
    probingLabel: string;
    profiles: Record<ResourceProfile, string>;
  };
  settings: {
    regionLabel: string;
    heading: string;
    closeSettings: string;
    categories: {
      general: string;
      modelos: string;
      rendimiento: string;
      privacidad: string;
    };
    general: {
      title: string;
      subtitle: string;
      localeLabel: string;
      localeDesc: string;
      localeEs: string;
      localeEn: string;
      themeLabel: string;
      themeDesc: string;
      themeDark: string;
      themeLight: string;
      startupModeLabel: string;
      startupModeDesc: string;
      startupIde: string;
      startupApp: string;
      editorSettingsTitle: string;
      editorSettingsDesc: string;
      editorSettingsShortcutLabel: string;
      keybindingsShortcutLabel: string;
    };
    modelos: {
      title: string;
      subtitle: string;
      refreshHardware: string;
      readinessHeading: string;
      systemRam: string;
      freeRam: string;
      gpuBackend: string;
      activeProfile: string;
      ideBudget: string;
      mountTitle: string;
      mountDesc: string;
      mountItems: readonly string[];
      openPerformanceBtn: string;
    };
    rendimiento: {
      title: string;
      subtitle: string;
      refreshButton: string;
      snapshotHeading: string;
      probingNotice: string;
      totalRam: string;
      freeRam: string;
      cpuCores: string;
      gpuBackend: string;
      recommendedProfile: string;
      activeProfile: string;
      activeCaps: string;
      profilesHeading: string;
      recommendedBadge: string;
      appBudgetLabel: string;
      ideBudgetLabel: string;
      activeButtonPrefix: string;
      useEco: string;
      useBalanced: string;
      usePerformance: string;
      ecoTarget: string;
      ecoGuidance: string;
      balancedTarget: string;
      balancedGuidance: string;
      performanceTarget: string;
      performanceGuidance: string;
    };
    privacidad: {
      title: string;
      subtitle: string;
      offlineLabel: string;
      offlineDesc: string;
      offlineOn: string;
      offlineOff: string;
      telemetryLabel: string;
      telemetryDesc: string;
      telemetryVerified: string;
    };
  };
  errors: {
    invalidProjectPayload: string;
  };
}

export const MESSAGES: Record<Locale, Messages> = {
  es: {
    topbar: {
      modeTablistLabel: "Modo de trabajo",
      ideTab: "IDE",
      agentsTab: "Agents",
      activeRepositoryLabel: "Repositorio activo",
      noRepositoryOption: "Sin repositorio",
      toggleSidebar: "Alternar barra lateral",
      openSettings: "Abrir ajustes de Gaolda",
      openSettingsTooltip: "Ajustes de Gaolda (⇧⌘J)",
    },
    activityBar: {
      navLabel: "Barra de actividad",
      ideExplorer: "Explorador IDE (⌘E)",
      agentsChat: "Chat de Agentes (⌘E)",
      telemetryShield: "0 Telemetría y Privacidad",
      settings: "Ajustes de Gaolda (⇧⌘J)",
    },
    statusBar: {
      regionLabel: "Barra de estado",
      idePrefix: "IDE",
      states: {
        ready: "Listo",
        booting: "Iniciando",
        stopping: "Deteniendo",
        hibernated: "Hibernado",
      },
      hibernateQuick: "Hibernar",
      probingHardware: "Sondeando…",
      offlineBadge: "Offline",
      offlineTooltip: "Modo Offline (Feria) activo · Abrir Privacidad y Offline",
      hardwareTooltip: "Perfil activo y RAM · Abrir Rendimiento y RAM",
      localeTooltip: "Idioma activo · Abrir Ajustes generales",
      localeBadge: "ES",
    },
    ide: {
      explorerHeading: "EXPLORADOR",
      explorerRegionLabel: "Explorador de repositorio",
      emptyCanvasLabel: "Lienzo de bienvenida de Gaolda IDE",
      noFolderOpened: "Ninguna carpeta abierta en este espacio de trabajo.",
      openFolder: "+ Abrir carpeta",
      enterPath: "Ingresar ruta",
      repoPathLabel: "Ruta del repositorio",
      repoPathPlaceholder: "/ruta/al/repositorio",
      displayNameLabel: "Nombre visible (opcional)",
      displayNamePlaceholder: "mi-proyecto",
      registerButton: "Abrir",
      cancelButton: "Cancelar",
      invalidPathError: "Ingresa una ruta de directorio válida.",
      emptySubtitle: "Workbench nativo ligero · Theia hibernado hasta abrir una carpeta",
      shortcutAgents: "Cambiar a Agents",
      shortcutSettings: "Ajustes de Gaolda",
      shortcutOpenFolder: "Abrir carpeta",
      hibernatedLabel: "IDE hibernado",
      hibernatedTitle: "Eclipse Theia hibernado",
      hibernatedBodyPrefix: "El Extension Host está detenido (0 MiB de IDE RAM) para",
      wakeIde: "Despertar IDE",
      backToAgents: "Volver a Agents",
      workspaceLabel: "Espacio de trabajo Modo IDE",
      iframeTitle: "Gaolda IDE Workspace",
      hibernateIde: "Hibernar IDE",
      hydrationLabel: "Estado de hidratación del IDE",
      bootFailedTitle: "No se pudo iniciar el host IDE",
      hydratingPrefix: "Hidratando Eclipse Theia para",
      startingBackend: "Iniciando backend Ring 3 de Theia y host Open VSX en localhost…",
      retryBoot: "Reintentar inicio",
    },
    agents: {
      regionLabel: "Espacio de trabajo de Agents",
      sidebarLabel: "Lista de repositorios",
      repositoriesHeading: "Repositorios",
      addRepository: "+ Agregar repositorio",
      enterPath: "Ingresar ruta",
      repoPathLabel: "Ruta del repositorio",
      repoPathPlaceholder: "/ruta/al/repositorio",
      displayNameLabel: "Nombre visible (opcional)",
      displayNamePlaceholder: "mi-proyecto",
      registerButton: "Registrar",
      cancelButton: "Cancelar",
      invalidPathError: "Ingresa una ruta de directorio válida.",
      emptyRepositories: "Aún no hay repositorios. Agrega una carpeta local para comenzar.",
      selectRepo: "Seleccionar",
      openInIde: "Abrir en IDE",
      removeRepo: "Quitar",
      hibernateIde: "Hibernar IDE",
      noActiveWorkspace: "Sin repositorio seleccionado",
      worktreeLabel: "Worktree activo",
      streamHeading: "Contexto del espacio de trabajo",
      streamSummary:
        "Modo Agents mantiene Eclipse Theia hibernado hasta que abras explícitamente un repositorio en Modo IDE.",
      streamWorkspaceLabel: "Repositorio",
      streamIdeLabel: "Host IDE",
      streamHardwareLabel: "Presupuesto de hardware",
      streamNote:
        "La ejecución autónoma de hilos multi-agente, worktrees y chat local con llama-server se conecta en Milestone 2.",
      streamPromptQueuedPrefix: "Borrador capturado localmente:",
      streamPromptMilestoneNote:
        "Los motores de inferencia y ejecución de agentes estarán disponibles a partir de Milestone 2.",
      composerLabel: "Mensaje para el agente",
      composerPlaceholder: "Pide un cambio o usa @archivo…",
      sendButton: "Enviar",
      modelChipPrefix: "Modelo",
      modelPopoverLabel: "Selector rápido de modelo y perfil",
      modelPopoverProfileLabel: "Perfil de hardware",
      modelPopoverMemoryLabel: "Presupuesto App / IDE",
      modelPopoverOfflineActive: "Modo Offline (Feria) activo · solo ejecución local",
      manageModelsAction: "⚙ Gestionar modelos (Model Hub)…",
      probingLabel: "Sondeando…",
      profiles: {
        eco: "Eco",
        balanced: "Balanced",
        performance: "Performance",
      },
    },
    settings: {
      regionLabel: "Ajustes de Gaolda",
      heading: "Gaolda Settings",
      closeSettings: "Cerrar ajustes",
      categories: {
        general: "General",
        modelos: "Modelos (Model Hub)",
        rendimiento: "Rendimiento y RAM",
        privacidad: "Privacidad y Offline",
      },
      general: {
        title: "General",
        subtitle:
          "Preferencias globales de Gaolda persistidas en el daemon y sincronizadas con Theia.",
        localeLabel: "Idioma / Language",
        localeDesc: "Sincroniza la interfaz de Gaolda y el parámetro --locale de Eclipse Theia.",
        localeEs: "Español",
        localeEn: "English",
        themeLabel: "Tema / Theme",
        themeDesc: "Paleta P2 Grafito Puro (Dark) o Warm Paper (Light) sin tinte verde.",
        themeDark: "Gaolda Dark (P2)",
        themeLight: "Gaolda Light",
        startupModeLabel: "Modo inicial",
        startupModeDesc: "Superficie predeterminada al iniciar Gaolda Desktop.",
        startupIde: "IDE",
        startupApp: "Agents",
        editorSettingsTitle: "Ajustes nativos del editor (VS Code / Theia)",
        editorSettingsDesc:
          "Los 500+ ajustes nativos de editor, temas .vsix, Open VSX y atajos de teclado viven nativamente dentro de Modo IDE.",
        editorSettingsShortcutLabel: "Editor Settings (nativo VS Code)",
        keybindingsShortcutLabel: "Keyboard Shortcuts (keybindings.json)",
      },
      modelos: {
        title: "Modelos (Model Hub)",
        subtitle:
          "Preparación de hardware del host para inferencia local y punto de montaje del Model Hub.",
        refreshHardware: "Actualizar hardware",
        readinessHeading: "Capacidad detectada del equipo",
        systemRam: "RAM total del sistema",
        freeRam: "RAM libre actual",
        gpuBackend: "Backend GPU",
        activeProfile: "Perfil activo",
        ideBudget: "Presupuesto App / IDE",
        mountTitle: "Punto de montaje · Milestone 2",
        mountDesc:
          "Sin descargas simuladas: los gestores reales de modelos locales y credenciales se habilitan en Milestone 2.",
        mountItems: [
          "llama-server on-demand (Metal / CUDA / Vulkan / CPU)",
          "Buscador Hugging Face GGUF con semáforo de RAM + importación desde USB",
          "Autodetección local y LAN de Ollama / LM Studio",
          "Claves API cifradas en el OS Keychain",
        ],
        openPerformanceBtn: "Cambiar perfil en Rendimiento y RAM",
      },
      rendimiento: {
        title: "Rendimiento y RAM",
        subtitle:
          "Telemetría Ring 1 en vivo y límites de memoria Resource-Aware entre App y Eclipse Theia.",
        refreshButton: "Actualizar",
        snapshotHeading: "Instantánea de hardware del host",
        probingNotice: "Sondeando RAM, núcleos de CPU y backend GPU del host…",
        totalRam: "RAM total del sistema",
        freeRam: "RAM libre del sistema",
        cpuCores: "Núcleos CPU",
        gpuBackend: "Backend GPU",
        recommendedProfile: "Perfil recomendado",
        activeProfile: "Perfil activo",
        activeCaps: "Límites activos (App / IDE)",
        profilesHeading: "Perfiles de asignación de recursos",
        recommendedBadge: "recomendado",
        appBudgetLabel: "App objetivo / máx.",
        ideBudgetLabel: "IDE objetivo / máx.",
        activeButtonPrefix: "Activo",
        useEco: "Usar Eco",
        useBalanced: "Usar Balanced",
        usePerformance: "Usar Performance",
        ecoTarget: "≤ 8 GB RAM o solo CPU",
        ecoGuidance: "1 slot de inferencia local · 1.5B–4B Q4_K_M · Hibernación perezosa del IDE",
        balancedTarget: "16 GB RAM",
        balancedGuidance: "7B–8B Q4 + FIM 1.5B · 4–6 agentes paralelos · Un LSP tibio",
        performanceTarget: "≥ 32 GB RAM / ≥ 12 GB VRAM",
        performanceGuidance: "14B–32B local + FIM residente · 8+ agentes paralelos · IDE residente",
      },
      privacidad: {
        title: "Privacidad y Offline",
        subtitle: "Control de red local-first y verificación estricta de cero telemetría.",
        offlineLabel: "Modo Offline (Feria)",
        offlineDesc:
          "Bloquea dependencias de red externas y prioriza únicamente recursos y modelos locales.",
        offlineOn: "Activado",
        offlineOff: "Desactivado",
        telemetryLabel: "0 Telemetría",
        telemetryDesc:
          "Gaolda Desktop, el daemon y Theia operan sin analytics, beacons ni recopilación de uso.",
        telemetryVerified: "Verificado · 0 conexiones de telemetría",
      },
    },
    errors: {
      invalidProjectPayload: "El daemon devolvió un payload de proyecto inválido.",
    },
  },
  en: {
    topbar: {
      modeTablistLabel: "Workspace mode",
      ideTab: "IDE",
      agentsTab: "Agents",
      activeRepositoryLabel: "Active repository",
      noRepositoryOption: "No repository",
      toggleSidebar: "Toggle Sidebar",
      openSettings: "Open Gaolda Settings",
      openSettingsTooltip: "Gaolda Settings (⇧⌘J)",
    },
    activityBar: {
      navLabel: "Activity Bar",
      ideExplorer: "IDE Explorer (⌘E)",
      agentsChat: "Agents Chat (⌘E)",
      telemetryShield: "0-Telemetry & Privacy",
      settings: "Gaolda Settings (⇧⌘J)",
    },
    statusBar: {
      regionLabel: "Status Bar",
      idePrefix: "IDE",
      states: {
        ready: "Ready",
        booting: "Booting",
        stopping: "Stopping",
        hibernated: "Hibernated",
      },
      hibernateQuick: "Hibernate",
      probingHardware: "Probing…",
      offlineBadge: "Offline",
      offlineTooltip: "Offline Mode (Fair) active · Open Privacy & Offline",
      hardwareTooltip: "Active profile & RAM · Open Performance & RAM",
      localeTooltip: "Active language · Open General Settings",
      localeBadge: "EN",
    },
    ide: {
      explorerHeading: "EXPLORER",
      explorerRegionLabel: "Repository Explorer",
      emptyCanvasLabel: "Gaolda IDE empty workbench",
      noFolderOpened: "No folder opened in this workspace yet.",
      openFolder: "+ Open Folder",
      enterPath: "Enter Path",
      repoPathLabel: "Repository path",
      repoPathPlaceholder: "/path/to/repository",
      displayNameLabel: "Display name (optional)",
      displayNamePlaceholder: "my-project",
      registerButton: "Open",
      cancelButton: "Cancel",
      invalidPathError: "Enter a valid repository directory path.",
      emptySubtitle: "Lightweight native workbench · Theia hibernated until a folder is opened",
      shortcutAgents: "Switch to Agents",
      shortcutSettings: "Gaolda Settings",
      shortcutOpenFolder: "Open Folder",
      hibernatedLabel: "IDE hibernated state",
      hibernatedTitle: "Eclipse Theia Hibernated",
      hibernatedBodyPrefix: "The Extension Host is stopped (0 MiB IDE RAM) for",
      wakeIde: "Wake IDE",
      backToAgents: "Back to Agents",
      workspaceLabel: "Modo IDE Workspace",
      iframeTitle: "Gaolda IDE Workspace",
      hibernateIde: "Hibernate IDE",
      hydrationLabel: "IDE hydration status",
      bootFailedTitle: "IDE Host Failed to Start",
      hydratingPrefix: "Hydrating Eclipse Theia for",
      startingBackend: "Starting lazy Ring 3 Theia backend and Open VSX host on localhost…",
      retryBoot: "Retry Boot",
    },
    agents: {
      regionLabel: "Agents Workspace",
      sidebarLabel: "Repository List",
      repositoriesHeading: "Repositories",
      addRepository: "+ Add Repository",
      enterPath: "Enter Path",
      repoPathLabel: "Repository path",
      repoPathPlaceholder: "/path/to/repository",
      displayNameLabel: "Display name (optional)",
      displayNamePlaceholder: "my-project",
      registerButton: "Register",
      cancelButton: "Cancel",
      invalidPathError: "Enter a valid repository directory path.",
      emptyRepositories: "No repositories registered yet. Add a local folder to begin.",
      selectRepo: "Select",
      openInIde: "Open in IDE",
      removeRepo: "Remove",
      hibernateIde: "Hibernate IDE",
      noActiveWorkspace: "No repository selected",
      worktreeLabel: "Active worktree",
      streamHeading: "Workspace Context",
      streamSummary:
        "Agents mode keeps Eclipse Theia hibernated until you explicitly open a repository in IDE mode.",
      streamWorkspaceLabel: "Repository",
      streamIdeLabel: "IDE Host",
      streamHardwareLabel: "Hardware Budget",
      streamNote:
        "Autonomous multi-agent thread execution, Git worktrees, and local llama-server chat arrive in Milestone 2.",
      streamPromptQueuedPrefix: "Draft captured locally:",
      streamPromptMilestoneNote:
        "Inference backends and agent thread execution land in Milestone 2.",
      composerLabel: "Prompt for agent",
      composerPlaceholder: "Ask for a change or use @file…",
      sendButton: "Send",
      modelChipPrefix: "Model",
      modelPopoverLabel: "Quick model and profile switcher",
      modelPopoverProfileLabel: "Hardware Profile",
      modelPopoverMemoryLabel: "App / IDE Budget",
      modelPopoverOfflineActive: "Offline Mode (Fair) active · local-only execution",
      manageModelsAction: "⚙ Manage models (Model Hub)…",
      probingLabel: "Probing…",
      profiles: {
        eco: "Eco",
        balanced: "Balanced",
        performance: "Performance",
      },
    },
    settings: {
      regionLabel: "Gaolda Settings",
      heading: "Gaolda Settings",
      closeSettings: "Close Settings",
      categories: {
        general: "General",
        modelos: "Models (Model Hub)",
        rendimiento: "Performance & RAM",
        privacidad: "Privacy & Offline",
      },
      general: {
        title: "General",
        subtitle: "Global Gaolda preferences persisted by the daemon and synced with Theia.",
        localeLabel: "Idioma / Language",
        localeDesc: "Synchronizes the Gaolda workbench UI and Eclipse Theia --locale.",
        localeEs: "Español",
        localeEn: "English",
        themeLabel: "Theme",
        themeDesc: "Pure Graphite P2 (Dark) or Warm Paper (Light) with zero green tint.",
        themeDark: "Gaolda Dark (P2)",
        themeLight: "Gaolda Light",
        startupModeLabel: "Startup mode",
        startupModeDesc: "Default surface shown when launching Gaolda Desktop.",
        startupIde: "IDE",
        startupApp: "Agents",
        editorSettingsTitle: "Native Editor Settings (VS Code / Theia)",
        editorSettingsDesc:
          "All 500+ native editor settings, .vsix themes, Open VSX extensions, and keybindings live natively inside IDE mode.",
        editorSettingsShortcutLabel: "Editor Settings (native VS Code)",
        keybindingsShortcutLabel: "Keyboard Shortcuts (keybindings.json)",
      },
      modelos: {
        title: "Models (Model Hub)",
        subtitle: "Host hardware readiness for local inference and Model Hub mount point.",
        refreshHardware: "Refresh Hardware",
        readinessHeading: "Detected Host Readiness",
        systemRam: "Total System RAM",
        freeRam: "Free System RAM",
        gpuBackend: "GPU Backend",
        activeProfile: "Active Profile",
        ideBudget: "App / IDE Budget",
        mountTitle: "Milestone 2 Mount Point",
        mountDesc:
          "Zero simulated downloads: real local inference runners and credential vaults land in Milestone 2.",
        mountItems: [
          "On-demand llama-server (Metal / CUDA / Vulkan / CPU)",
          "Hugging Face GGUF search with RAM-fit indicator + USB import",
          "Local & LAN auto-discovery for Ollama / LM Studio",
          "API keys stored in OS Keychain",
        ],
        openPerformanceBtn: "Adjust profile in Performance & RAM",
      },
      rendimiento: {
        title: "Performance & RAM",
        subtitle:
          "Live Ring 1 hardware telemetry and Resource-Aware memory caps across App and Eclipse Theia.",
        refreshButton: "Refresh",
        snapshotHeading: "Host Hardware Snapshot",
        probingNotice: "Probing host RAM, CPU cores, and GPU backend…",
        totalRam: "Total System RAM",
        freeRam: "Free System RAM",
        cpuCores: "CPU Cores",
        gpuBackend: "GPU Backend",
        recommendedProfile: "Recommended Profile",
        activeProfile: "Active Profile",
        activeCaps: "Active Caps (App / IDE)",
        profilesHeading: "Resource Allocation Profiles",
        recommendedBadge: "recommended",
        appBudgetLabel: "App Target / Max",
        ideBudgetLabel: "IDE Target / Max",
        activeButtonPrefix: "Active",
        useEco: "Use Eco",
        useBalanced: "Use Balanced",
        usePerformance: "Use Performance",
        ecoTarget: "≤ 8 GB RAM or CPU-only",
        ecoGuidance: "1 local inference slot · 1.5B–4B Q4_K_M · Lazy IDE hibernation",
        balancedTarget: "16 GB RAM",
        balancedGuidance: "7B–8B Q4 + FIM 1.5B · 4–6 parallel agents · Single warm LSP",
        performanceTarget: "≥ 32 GB RAM / ≥ 12 GB VRAM",
        performanceGuidance: "14B–32B local + resident FIM · 8+ parallel agents · Resident IDE",
      },
      privacidad: {
        title: "Privacy & Offline",
        subtitle: "Local-first network posture and strictly enforced zero telemetry.",
        offlineLabel: "Offline Mode (Fair)",
        offlineDesc:
          "Restricts external network lookups and prioritizes local workspaces and local models only.",
        offlineOn: "Enabled",
        offlineOff: "Disabled",
        telemetryLabel: "0 Telemetry",
        telemetryDesc:
          "Gaolda Desktop, daemon, and Theia run with zero analytics, beacons, or usage tracking.",
        telemetryVerified: "Verified · Zero telemetry connections",
      },
    },
    errors: {
      invalidProjectPayload: "Daemon returned an invalid project payload.",
    },
  },
};

export function getMessages(locale: Locale): Messages {
  return MESSAGES[locale];
}
