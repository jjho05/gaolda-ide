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
    agentsPrefix: string;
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
    hibernateAgents: string;
    wakeAgents: string;
    retryBoot: string;
    noActiveWorkspace: string;
    worktreeLabel: string;
    iframeTitle: string;
    engineBadge: string;
    bootingTitle: string;
    bootingDesc: string;
    bootFailedTitle: string;
    hibernatedTitle: string;
    hibernatedDesc: string;
    manageModelsBtn: string;
    probingLabel: string;
    profiles: Record<ResourceProfile, string>;
  };
  settings: {
    regionLabel: string;
    heading: string;
    closeSettings: string;
    searchPlaceholder: string;
    searchNoResults: string;
    syncedBadge: string;
    groups: {
      editorWorkbench: string;
      gaoldaAi: string;
    };
    categories: {
      general: string;
      editor: string;
      files: string;
      modelos: string;
      agentes: string;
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
      commonEditorHeading: string;
      commonEditorSubtitle: string;
      keybindingsShortcutLabel: string;
    };
    editor: {
      title: string;
      subtitle: string;
      fontFamilyLabel: string;
      fontFamilyDesc: string;
      fontSizeLabel: string;
      fontSizeDesc: string;
      fontLigaturesLabel: string;
      fontLigaturesDesc: string;
      tabSizeLabel: string;
      tabSizeDesc: string;
      insertSpacesLabel: string;
      insertSpacesDesc: string;
      wordWrapLabel: string;
      wordWrapDesc: string;
      formatOnSaveLabel: string;
      formatOnSaveDesc: string;
      minimapLabel: string;
      minimapDesc: string;
      lineNumbersLabel: string;
      lineNumbersDesc: string;
      cursorStyleLabel: string;
      cursorStyleDesc: string;
      enabledText: string;
      disabledText: string;
    };
    files: {
      title: string;
      subtitle: string;
      autoSaveLabel: string;
      autoSaveDesc: string;
      autoSaveDelayLabel: string;
      autoSaveDelayDesc: string;
      terminalFontSizeLabel: string;
      terminalFontSizeDesc: string;
      terminalBlinkLabel: string;
      terminalBlinkDesc: string;
      gitAutoFetchLabel: string;
      gitAutoFetchDesc: string;
      gitConfirmSyncLabel: string;
      gitConfirmSyncDesc: string;
    };
    agentes: {
      title: string;
      subtitle: string;
      engineHeading: string;
      engineName: string;
      engineDesc: string;
      statusLabel: string;
      workspaceLabel: string;
      telemetryLabel: string;
      telemetryValue: string;
      wakeButton: string;
      hibernateButton: string;
      clisHeading: string;
      clisDesc: string;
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
      openPerformanceBtn: string;
      offlineBannerTitle: string;
      offlineBannerDesc: string;
      tabs: {
        tablistLabel: string;
        local: string;
        discover: string;
        external: string;
        cloud: string;
      };
      runtime: {
        heading: string;
        installed: string;
        notInstalled: string;
        backendLabel: string;
        binaryPathLabel: string;
        versionLabel: string;
        importPathLabel: string;
        importPathPlaceholder: string;
        browseBinaryBtn: string;
        importBinaryBtn: string;
        installUrlLabel: string;
        installUrlPlaceholder: string;
        installShaLabel: string;
        installBtn: string;
        offlineInstallHint: string;
      };
      activeModel: {
        heading: string;
        stateLabel: string;
        modelLabel: string;
        portLabel: string;
        ctxLabel: string;
        ramLabel: string;
        speedLabel: string;
        unloadBtn: string;
        noActiveModel: string;
        states: {
          unloaded: string;
          loading: string;
          ready: string;
          unloading: string;
        };
      };
      ramFit: {
        green: string;
        yellow: string;
        red: string;
        suggestedCtxHint: string;
        estimatedRamLabel: string;
      };
      localModels: {
        heading: string;
        empty: string;
        loadBtn: string;
        loadedBadge: string;
        unloadBtn: string;
        deleteBtn: string;
        shaPrefix: string;
        sourceLabels: {
          catalog: string;
          huggingface: string;
          usb: string;
        };
        redConfirmTitle: string;
        redConfirmDesc: string;
        redConfirmCancel: string;
        redConfirmProceed: string;
      };
      usbImport: {
        heading: string;
        desc: string;
        browseBtn: string;
        pathLabel: string;
        pathPlaceholder: string;
        displayNameLabel: string;
        displayNamePlaceholder: string;
        copyLabel: string;
        importBtn: string;
        invalidPath: string;
      };
      discover: {
        hfHeading: string;
        hfPlaceholder: string;
        hfSearchLabel: string;
        hfSearchBtn: string;
        hfEmpty: string;
        hfNoResults: string;
        offlineBlocked: string;
        catalogHeading: string;
        catalogEmpty: string;
        downloadBtn: string;
        installedBadge: string;
        fimBadge: string;
        downloadsHeading: string;
        cancelDownloadBtn: string;
        downloadStates: {
          downloading: string;
          verifying: string;
          completed: string;
          failed: string;
          cancelled: string;
        };
      };
      external: {
        heading: string;
        desc: string;
        discoverBtn: string;
        discovering: string;
        lanHeading: string;
        lanLabel: string;
        lanPlaceholder: string;
        addLanBtn: string;
        removeLanBtn: string;
        lanEmpty: string;
        reachable: string;
        unreachable: string;
        modelsAvailable: string;
        noModels: string;
        useForChat: string;
        useForAgent: string;
      };
      cloud: {
        heading: string;
        desc: string;
        presetLabel: string;
        idLabel: string;
        providerLabel: string;
        displayNameLabel: string;
        baseUrlLabel: string;
        defaultModelLabel: string;
        apiKeyLabel: string;
        apiKeyPlaceholder: string;
        apiKeyStoredPlaceholder: string;
        promptCacheLabel: string;
        enabledLabel: string;
        saveBtn: string;
        listHeading: string;
        emptyList: string;
        keyStoredBadge: string;
        noKeyBadge: string;
        editBtn: string;
        testBtn: string;
        deleteKeyBtn: string;
        removeProviderBtn: string;
        testSuccess: string;
        testFailed: string;
      };
      router: {
        heading: string;
        desc: string;
        chatModelLabel: string;
        agentModelLabel: string;
        fimModelLabel: string;
        autoPlaceholder: string;
        ctxBudgetLabel: string;
        autoUnloadLabel: string;
        autoUnloadHint: string;
        chatLightModeLabel: string;
        chatLightModeDesc: string;
        saveRouterBtn: string;
        budgetCompareHeading: string;
        chatLightCardTitle: string;
        agentCardTitle: string;
        systemTokensLabel: string;
        toolTokensLabel: string;
        totalInputLabel: string;
        cacheSavingsLabel: string;
      };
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
      openSettings: "Abrir ajustes unificados",
      openSettingsTooltip: "Ajustes unificados (⌘,)",
    },
    activityBar: {
      navLabel: "Barra de actividad",
      ideExplorer: "Explorador IDE (⌘E)",
      agentsChat: "Modo Agents · DSH (⌘E)",
      telemetryShield: "0 Telemetría y Privacidad",
      settings: "Ajustes unificados (⌘,)",
    },
    statusBar: {
      regionLabel: "Barra de estado",
      idePrefix: "IDE",
      agentsPrefix: "Agents",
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
      shortcutAgents: "Cambiar a Agents (DeepSeek Harness)",
      shortcutSettings: "Ajustes unificados (VS Code + Gaolda)",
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
      emptyRepositories:
        "Aún no hay repositorios. Agrega una carpeta local o usa el entorno actual.",
      selectRepo: "Seleccionar",
      openInIde: "Abrir en IDE",
      removeRepo: "Quitar",
      hibernateIde: "Hibernar IDE",
      hibernateAgents: "Hibernar Agents",
      wakeAgents: "Despertar Agents",
      retryBoot: "Reintentar Agents",
      noActiveWorkspace: "Espacio local (sin repo)",
      worktreeLabel: "Directorio activo",
      iframeTitle: "Gaolda Agents (DeepSeek Harness)",
      engineBadge: "DSH · 0 Telemetría",
      bootingTitle: "Iniciando Gaolda Agents (DeepSeek Harness)…",
      bootingDesc:
        "Cargando runtime Cordis sin telemetría, paleta P2 Grafito Puro y gateway loopback en 127.0.0.1…",
      bootFailedTitle: "No se pudo iniciar el host de Agents",
      hibernatedTitle: "Host de Agents hibernado",
      hibernatedDesc:
        "DeepSeek Harness está detenido (0 MiB de RAM de agentes). Puedes despertarlo cuando quieras.",
      manageModelsBtn: "⚙ Modelos",
      probingLabel: "Sondeando…",
      profiles: {
        eco: "Eco",
        balanced: "Balanced",
        performance: "Performance",
      },
    },
    settings: {
      regionLabel: "Ajustes unificados",
      heading: "Ajustes",
      closeSettings: "Cerrar ajustes",
      searchPlaceholder: "Buscar ajustes (autoSave, fontSize, tabSize, wordWrap, idioma, offline)…",
      searchNoResults: "Ningún ajuste coincide con la búsqueda actual.",
      syncedBadge: "Sincronizado con ~/.theia/settings.json",
      groups: {
        editorWorkbench: "Editor y Workbench (VS Code)",
        gaoldaAi: "Gaolda IA y Modelos",
      },
      categories: {
        general: "Comúnmente usados",
        editor: "Editor de texto",
        files: "Archivos, Terminal y Git",
        modelos: "Modelos (Model Hub)",
        agentes: "Agentes (DeepSeek Harness)",
        rendimiento: "Rendimiento y RAM",
        privacidad: "Privacidad y Offline",
      },
      general: {
        title: "General",
        subtitle:
          "Preferencias de Gaolda y ajustes clave de VS Code directamente aquí, sin cambiar de ruta.",
        localeLabel: "Idioma / Language",
        localeDesc: "Sincroniza la interfaz de Gaolda y el parámetro de idioma de Eclipse Theia.",
        localeEs: "Español",
        localeEn: "English",
        themeLabel: "Tema / Theme",
        themeDesc:
          "Paleta P2 Grafito Puro (Dark) o Warm Paper (Light), sincronizada con Theia y DeepSeek Harness.",
        themeDark: "Gaolda Dark (P2)",
        themeLight: "Gaolda Light",
        startupModeLabel: "Modo inicial",
        startupModeDesc: "Superficie predeterminada al iniciar Gaolda Desktop.",
        startupIde: "IDE",
        startupApp: "Agents",
        commonEditorHeading: "Editor de texto y archivos (VS Code / settings.json)",
        commonEditorSubtitle:
          "Cada cambio se guarda atómicamente en ~/.theia/settings.json preservando tus extensiones.",
        keybindingsShortcutLabel: "Atajos de teclado en Theia (keybindings.json)",
      },
      editor: {
        title: "Editor de texto",
        subtitle:
          "Ajustes nativos de Monaco / VS Code escritos directamente en ~/.theia/settings.json.",
        fontFamilyLabel: "Editor: Font Family",
        fontFamilyDesc: "Tipografía principal del editor de código.",
        fontSizeLabel: "Editor: Font Size",
        fontSizeDesc: "Tamaño de fuente en píxeles (8–36).",
        fontLigaturesLabel: "Editor: Font Ligatures",
        fontLigaturesDesc:
          "Habilita ligaduras tipográficas en fuentes compatibles (JetBrains Mono).",
        tabSizeLabel: "Editor: Tab Size",
        tabSizeDesc: "Número de espacios equivalentes a una tabulación.",
        insertSpacesLabel: "Editor: Insert Spaces",
        insertSpacesDesc: "Inserta espacios al presionar Tab.",
        wordWrapLabel: "Editor: Word Wrap",
        wordWrapDesc: "Controla cómo se ajustan las líneas largas en el editor.",
        formatOnSaveLabel: "Editor: Format On Save",
        formatOnSaveDesc: "Formatea el archivo automáticamente al guardar.",
        minimapLabel: "Editor: Minimap",
        minimapDesc: "Muestra u oculta el minimapa lateral del archivo.",
        lineNumbersLabel: "Editor: Line Numbers",
        lineNumbersDesc: "Estilo de numeración de líneas (on / relative / off).",
        cursorStyleLabel: "Editor: Cursor Style",
        cursorStyleDesc: "Forma del cursor en el editor (line / block / underline).",
        enabledText: "Activado",
        disabledText: "Desactivado",
      },
      files: {
        title: "Archivos, Terminal y Git",
        subtitle:
          "Auto Save, terminal integrada y comportamiento base de Git sincronizados con settings.json.",
        autoSaveLabel: "Files: Auto Save",
        autoSaveDesc: "Controla el guardado automático de archivos modificados.",
        autoSaveDelayLabel: "Files: Auto Save Delay (ms)",
        autoSaveDelayDesc: "Retraso en milisegundos antes de guardar en modo afterDelay.",
        terminalFontSizeLabel: "Terminal: Integrated Font Size",
        terminalFontSizeDesc: "Tamaño de fuente de la terminal integrada (px).",
        terminalBlinkLabel: "Terminal: Cursor Blinking",
        terminalBlinkDesc: "Controla si el cursor de la terminal parpadea.",
        gitAutoFetchLabel: "Git: Autofetch",
        gitAutoFetchDesc: "Ejecuta git fetch periódicamente en segundo plano.",
        gitConfirmSyncLabel: "Git: Confirm Sync",
        gitConfirmSyncDesc: "Solicita confirmación antes de sincronizar repositorios Git.",
      },
      agentes: {
        title: "Agentes (DeepSeek Harness)",
        subtitle:
          "Motor compuesto sobre @deepseek-ai/dsh (MIT) con perfil Cordis sin telemetría ni cuentas.",
        engineHeading: "Estado del host de Agentes",
        engineName: "DeepSeek Harness (Cordis · @gaolda/agent-harness)",
        engineDesc:
          "Corre en 127.0.0.1 detrás de un gateway con token de sesión de 256 bits y tema P2 inyectado.",
        statusLabel: "Estado actual",
        workspaceLabel: "Directorio activo",
        telemetryLabel: "Plugins bloqueados",
        telemetryValue:
          "otel, product-analytics, deepseek-account, ui-brand-official, session-title-llm, recommendations, office-kit",
        wakeButton: "Despertar Agents",
        hibernateButton: "Hibernar Agents",
        clisHeading: "Orquestación con los 5 CLIs y Worktrees",
        clisDesc:
          "Claude Code, OpenCode, Codex CLI, Gemini CLI y Pi se integran con políticas de worktree y Trust Grant en los siguientes hitos.",
      },
      modelos: {
        title: "Modelos (Model Hub)",
        subtitle:
          "Inferencia local GGUF con llama-server, catálogo y Hugging Face, importación USB, Ollama/LM Studio, Keychain cloud y presupuesto de tokens.",
        refreshHardware: "Actualizar hardware",
        readinessHeading: "Capacidad detectada del equipo",
        systemRam: "RAM total del sistema",
        freeRam: "RAM libre actual",
        gpuBackend: "Backend GPU",
        activeProfile: "Perfil activo",
        ideBudget: "Presupuesto App / IDE",
        openPerformanceBtn: "Ajustar perfil",
        offlineBannerTitle: "Modo Offline (Feria) activo",
        offlineBannerDesc:
          "La búsqueda en Hugging Face, descargas remotas, hosts LAN y proveedores Cloud están bloqueados. Importa GGUF/llama-server por USB o usa modelos y Ollama/LM Studio locales.",
        tabs: {
          tablistLabel: "Secciones del Model Hub",
          local: "Locales (GGUF)",
          discover: "Descubrir (Catálogo y HF)",
          external: "Ollama / LM Studio",
          cloud: "APIs Cloud y Caché",
        },
        runtime: {
          heading: "Runtime local llama-server",
          installed: "Instalado",
          notInstalled: "No instalado",
          backendLabel: "Backend",
          binaryPathLabel: "Binario",
          versionLabel: "Versión",
          importPathLabel: "Ruta del binario llama-server",
          importPathPlaceholder: "/Volumes/USB/llama-server",
          browseBinaryBtn: "Seleccionar binario",
          importBinaryBtn: "Importar Runtime",
          installUrlLabel: "URL de descarga verificada (opcional)",
          installUrlPlaceholder: "https://.../llama-server",
          installShaLabel: "SHA-256 esperado (opcional)",
          installBtn: "Descargar Runtime",
          offlineInstallHint:
            "Descarga remota bloqueada en Modo Offline; importa el binario local desde USB o disco.",
        },
        activeModel: {
          heading: "Motor de inferencia local",
          stateLabel: "Estado",
          modelLabel: "Modelo activo",
          portLabel: "Endpoint",
          ctxLabel: "Contexto",
          ramLabel: "RAM est.",
          speedLabel: "Velocidad",
          unloadBtn: "Descargar de RAM",
          noActiveModel: "Ningún modelo GGUF cargado (0 MiB)",
          states: {
            unloaded: "Descargado",
            loading: "Cargando",
            ready: "Listo",
            unloading: "Descargando",
          },
        },
        ramFit: {
          green: "Óptimo",
          yellow: "Ajustado",
          red: "Excede RAM",
          suggestedCtxHint: "Sugerido ctx ≤ 8192",
          estimatedRamLabel: "RAM est.",
        },
        localModels: {
          heading: "Modelos GGUF instalados",
          empty:
            "Aún no tienes modelos GGUF locales. Descarga uno desde Descubrir o importa un .gguf desde USB.",
          loadBtn: "Cargar",
          loadedBadge: "Cargado",
          unloadBtn: "Descargar de RAM",
          deleteBtn: "Eliminar",
          shaPrefix: "SHA-256",
          sourceLabels: {
            catalog: "Catálogo",
            huggingface: "Hugging Face",
            usb: "USB / Local",
          },
          redConfirmTitle: "Confirmar carga de modelo Rojo (excede RAM libre)",
          redConfirmDesc:
            "Este modelo supera el 75% de tu RAM libre actual y puede provocar paginación intensa u OOM en este equipo.",
          redConfirmCancel: "Cancelar",
          redConfirmProceed: "Cargar de todos modos",
        },
        usbImport: {
          heading: "Importar .gguf desde USB / disco (100% Offline)",
          desc: "Valida encabezado mágico GGUF y calcula SHA-256 sin tocar el archivo original en tu USB.",
          browseBtn: "Seleccionar .gguf",
          pathLabel: "Ruta del archivo .gguf",
          pathPlaceholder: "/Volumes/USB/qwen2.5-coder.gguf",
          displayNameLabel: "Nombre visible (opcional)",
          displayNamePlaceholder: "Mi modelo local",
          copyLabel: "Copiar al directorio administrado (~/.gaolda/models)",
          importBtn: "Importar GGUF",
          invalidPath: "Ingresa o selecciona una ruta de archivo .gguf válida.",
        },
        discover: {
          hfHeading: "Buscador Hugging Face GGUF",
          hfPlaceholder: "qwen2.5-coder, deepseek-coder, llama-3.2…",
          hfSearchLabel: "Buscar Hugging Face GGUF",
          hfSearchBtn: "Buscar en Hugging Face",
          hfEmpty: "Escribe un nombre o familia de modelo para buscar archivos .gguf.",
          hfNoResults: "No se encontraron archivos .gguf para esa búsqueda.",
          offlineBlocked:
            "Modo Offline (Feria) activo: búsqueda y descargas remotas bloqueadas. Usa Importar GGUF en Locales.",
          catalogHeading: "Catálogo curado offline-safe",
          catalogEmpty: "No hay entradas de catálogo disponibles.",
          downloadBtn: "Descargar",
          installedBadge: "Instalado",
          fimBadge: "FIM Tab",
          downloadsHeading: "Descargas activas",
          cancelDownloadBtn: "Cancelar descarga",
          downloadStates: {
            downloading: "Descargando",
            verifying: "Verificando SHA-256",
            completed: "Completado",
            failed: "Error",
            cancelled: "Cancelado",
          },
        },
        external: {
          heading: "Motores locales y LAN (Ollama / LM Studio)",
          desc: "Autodetecta Ollama (:11434) y LM Studio (:1234) sin bloquear el arranque. Compatibles directamente con DeepSeek Harness.",
          discoverBtn: "Autodetectar",
          discovering: "Sondeando…",
          lanHeading: "Hosts LAN personalizados",
          lanLabel: "URL base del nodo LAN",
          lanPlaceholder: "http://192.168.1.50:11434",
          addLanBtn: "Agregar LAN",
          removeLanBtn: "Quitar",
          lanEmpty: "Sin hosts LAN configurados (solo loopback local).",
          reachable: "Conectado",
          unreachable: "No disponible",
          modelsAvailable: "Modelos detectados",
          noModels: "Sin modelos publicados.",
          useForChat: "Usar en Chat",
          useForAgent: "Usar en Agente",
        },
        cloud: {
          heading: "APIs Cloud (OS Keychain)",
          desc: "Las claves API se guardan cifradas exclusivamente en el Keychain del sistema operativo; nunca se escriben en SQLite ni YAML.",
          presetLabel: "Plantilla de proveedor",
          idLabel: "ID de ruta",
          providerLabel: "Tipo de API",
          displayNameLabel: "Nombre visible",
          baseUrlLabel: "URL base",
          defaultModelLabel: "Modelo predeterminado",
          apiKeyLabel: "API Key (OS Keychain)",
          apiKeyPlaceholder: "sk-…",
          apiKeyStoredPlaceholder: "Guardada en Keychain (vacía = conservar)",
          promptCacheLabel: "Habilitar Prompt Caching (cacheRetention: long)",
          enabledLabel: "Proveedor habilitado",
          saveBtn: "Guardar proveedor",
          listHeading: "Proveedores configurados",
          emptyList: "Ningún proveedor Cloud configurado todavía.",
          keyStoredBadge: "Keychain activo",
          noKeyBadge: "Sin clave",
          editBtn: "Editar",
          testBtn: "Probar conexión",
          deleteKeyBtn: "Eliminar clave",
          removeProviderBtn: "Quitar proveedor",
          testSuccess: "Conectado",
          testFailed: "Error",
        },
        router: {
          heading: "Enrutador híbrido y presupuesto de tokens",
          desc: "Asigna modelos por rol (Chat Ligero, Agente, FIM), ajusta la ventana de contexto y controla el auto-descargado por inactividad.",
          chatModelLabel: "Modelo para Chat Ligero",
          agentModelLabel: "Modelo para Agente (DSH)",
          fimModelLabel: "Modelo para Autocompletado (FIM)",
          autoPlaceholder: "Automático (local → Ollama/LM Studio → Cloud)",
          ctxBudgetLabel: "Presupuesto de contexto (tokens)",
          autoUnloadLabel: "Auto-descargar tras inactividad (min)",
          autoUnloadHint: "0 = mantener residente en RAM",
          chatLightModeLabel: "Modo Chat Ligero",
          chatLightModeDesc:
            "Omite esquemas pesados de herramientas cuando chateas para ahorrar tokens y acelerar el TTFB.",
          saveRouterBtn: "Guardar enrutamiento",
          budgetCompareHeading: "Comparativa en vivo: Chat Ligero vs Agente",
          chatLightCardTitle: "Chat Ligero",
          agentCardTitle: "Modo Agente (8 herramientas)",
          systemTokensLabel: "System prompt",
          toolTokensLabel: "Esquemas de herramientas",
          totalInputLabel: "Tokens de entrada est.",
          cacheSavingsLabel: "Ahorro Prompt Cache est.",
        },
      },
      rendimiento: {
        title: "Rendimiento y RAM",
        subtitle:
          "Telemetría Ring 1 en vivo y límites de memoria Resource-Aware entre App, Agents y Theia.",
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
        ecoGuidance: "1 slot de inferencia local · 1.5B–4B Q4_K_M · Hibernación perezosa",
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
          "Bloquea dependencias de red externas (incluyendo web-fetch en DSH) y trabaja solo local.",
        offlineOn: "Activado",
        offlineOff: "Desactivado",
        telemetryLabel: "0 Telemetría",
        telemetryDesc:
          "Gaolda Desktop, daemon, Theia y DeepSeek Harness operan con otel y analytics desactivados.",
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
      openSettings: "Open Unified Settings",
      openSettingsTooltip: "Unified Settings (⌘,)",
    },
    activityBar: {
      navLabel: "Activity Bar",
      ideExplorer: "IDE Explorer (⌘E)",
      agentsChat: "Agents Mode · DSH (⌘E)",
      telemetryShield: "0-Telemetry & Privacy",
      settings: "Unified Settings (⌘,)",
    },
    statusBar: {
      regionLabel: "Status Bar",
      idePrefix: "IDE",
      agentsPrefix: "Agents",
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
      shortcutAgents: "Switch to Agents (DeepSeek Harness)",
      shortcutSettings: "Unified Settings (VS Code + Gaolda)",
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
      emptyRepositories:
        "No repositories registered yet. Add a local folder or use current workspace.",
      selectRepo: "Select",
      openInIde: "Open in IDE",
      removeRepo: "Remove",
      hibernateIde: "Hibernate IDE",
      hibernateAgents: "Hibernate Agents",
      wakeAgents: "Wake Agents",
      retryBoot: "Retry Agents",
      noActiveWorkspace: "Local workspace (no repo)",
      worktreeLabel: "Active directory",
      iframeTitle: "Gaolda Agents (DeepSeek Harness)",
      engineBadge: "DSH · 0 Telemetry",
      bootingTitle: "Starting Gaolda Agents (DeepSeek Harness)…",
      bootingDesc:
        "Booting telemetry-free Cordis runtime, Pure Graphite P2 theme, and 127.0.0.1 loopback gateway…",
      bootFailedTitle: "Agents Host Failed to Start",
      hibernatedTitle: "Agents Host Hibernated",
      hibernatedDesc:
        "DeepSeek Harness is stopped (0 MiB agent RAM). Wake it whenever you want to launch a thread.",
      manageModelsBtn: "⚙ Models",
      probingLabel: "Probing…",
      profiles: {
        eco: "Eco",
        balanced: "Balanced",
        performance: "Performance",
      },
    },
    settings: {
      regionLabel: "Unified Settings",
      heading: "Settings",
      closeSettings: "Close Settings",
      searchPlaceholder:
        "Search settings (autoSave, fontSize, tabSize, wordWrap, language, offline)…",
      searchNoResults: "No settings match your search query.",
      syncedBadge: "Synced with ~/.theia/settings.json",
      groups: {
        editorWorkbench: "Editor & Workbench (VS Code)",
        gaoldaAi: "Gaolda AI & Models",
      },
      categories: {
        general: "Commonly Used",
        editor: "Text Editor",
        files: "Files, Terminal & Git",
        modelos: "Models (Model Hub)",
        agentes: "Agents (DeepSeek Harness)",
        rendimiento: "Performance & RAM",
        privacidad: "Privacy & Offline",
      },
      general: {
        title: "General",
        subtitle: "Gaolda preferences and core VS Code settings right here in one unified view.",
        localeLabel: "Idioma / Language",
        localeDesc: "Synchronizes the Gaolda workbench UI and Eclipse Theia locale.",
        localeEs: "Español",
        localeEn: "English",
        themeLabel: "Theme",
        themeDesc:
          "Pure Graphite P2 (Dark) or Warm Paper (Light), synced with Theia and DeepSeek Harness.",
        themeDark: "Gaolda Dark (P2)",
        themeLight: "Gaolda Light",
        startupModeLabel: "Startup mode",
        startupModeDesc: "Default surface shown when launching Gaolda Desktop.",
        startupIde: "IDE",
        startupApp: "Agents",
        commonEditorHeading: "Text Editor & Files (VS Code / settings.json)",
        commonEditorSubtitle:
          "Every edit atomically updates ~/.theia/settings.json while preserving extension settings.",
        keybindingsShortcutLabel: "Keyboard Shortcuts in Theia (keybindings.json)",
      },
      editor: {
        title: "Text Editor",
        subtitle: "Native Monaco / VS Code settings written directly to ~/.theia/settings.json.",
        fontFamilyLabel: "Editor: Font Family",
        fontFamilyDesc: "Primary monospace font family used in the code editor.",
        fontSizeLabel: "Editor: Font Size",
        fontSizeDesc: "Font size in pixels (8–36).",
        fontLigaturesLabel: "Editor: Font Ligatures",
        fontLigaturesDesc: "Enables font ligatures when supported by the selected font.",
        tabSizeLabel: "Editor: Tab Size",
        tabSizeDesc: "Number of spaces a tab is equal to.",
        insertSpacesLabel: "Editor: Insert Spaces",
        insertSpacesDesc: "Insert spaces when pressing Tab.",
        wordWrapLabel: "Editor: Word Wrap",
        wordWrapDesc: "Controls how long lines wrap in the editor.",
        formatOnSaveLabel: "Editor: Format On Save",
        formatOnSaveDesc: "Automatically format files on save.",
        minimapLabel: "Editor: Minimap",
        minimapDesc: "Controls whether the code minimap is shown.",
        lineNumbersLabel: "Editor: Line Numbers",
        lineNumbersDesc: "Controls line number display (on / relative / off).",
        cursorStyleLabel: "Editor: Cursor Style",
        cursorStyleDesc: "Controls the editor cursor style (line / block / underline).",
        enabledText: "Enabled",
        disabledText: "Disabled",
      },
      files: {
        title: "Files, Terminal & Git",
        subtitle: "Auto Save, integrated terminal, and Git defaults synced to settings.json.",
        autoSaveLabel: "Files: Auto Save",
        autoSaveDesc: "Controls automatic saving of dirty files.",
        autoSaveDelayLabel: "Files: Auto Save Delay (ms)",
        autoSaveDelayDesc: "Delay in milliseconds before saving in afterDelay mode.",
        terminalFontSizeLabel: "Terminal: Integrated Font Size",
        terminalFontSizeDesc: "Integrated terminal font size (px).",
        terminalBlinkLabel: "Terminal: Cursor Blinking",
        terminalBlinkDesc: "Controls whether the terminal cursor blinks.",
        gitAutoFetchLabel: "Git: Autofetch",
        gitAutoFetchDesc: "Periodically runs git fetch in the background.",
        gitConfirmSyncLabel: "Git: Confirm Sync",
        gitConfirmSyncDesc: "Ask for confirmation before synchronizing Git repositories.",
      },
      agentes: {
        title: "Agents (DeepSeek Harness)",
        subtitle:
          "Composed @deepseek-ai/dsh (MIT) Cordis engine with zero telemetry and zero mandatory accounts.",
        engineHeading: "Agents Host Status",
        engineName: "DeepSeek Harness (Cordis · @gaolda/agent-harness)",
        engineDesc:
          "Runs strictly on 127.0.0.1 behind a 256-bit loopback embed gateway with Gaolda P2 styling.",
        statusLabel: "Current state",
        workspaceLabel: "Active directory",
        telemetryLabel: "Disabled plugins",
        telemetryValue:
          "otel, product-analytics, deepseek-account, ui-brand-official, session-title-llm, recommendations, office-kit",
        wakeButton: "Wake Agents",
        hibernateButton: "Hibernate Agents",
        clisHeading: "5 External CLIs & Worktree Orchestration",
        clisDesc:
          "Claude Code, OpenCode, Codex CLI, Gemini CLI, and Pi integrate with Git worktrees and Trust Grant in upcoming milestones.",
      },
      modelos: {
        title: "Models (Model Hub)",
        subtitle:
          "Local GGUF inference via llama-server, catalog & Hugging Face search, USB import, Ollama/LM Studio, Keychain cloud vault, and token budgets.",
        refreshHardware: "Refresh Hardware",
        readinessHeading: "Detected Host Readiness",
        systemRam: "Total System RAM",
        freeRam: "Free System RAM",
        gpuBackend: "GPU Backend",
        activeProfile: "Active Profile",
        ideBudget: "App / IDE Budget",
        openPerformanceBtn: "Adjust Profile",
        offlineBannerTitle: "Offline Mode (Fair) active",
        offlineBannerDesc:
          "Hugging Face search, remote downloads, LAN hosts, and Cloud providers are blocked. Import GGUF/llama-server via USB or use local models & loopback Ollama/LM Studio.",
        tabs: {
          tablistLabel: "Model Hub sections",
          local: "Local (GGUF)",
          discover: "Discover (Catalog & HF)",
          external: "Ollama / LM Studio",
          cloud: "Cloud APIs & Cache",
        },
        runtime: {
          heading: "Local llama-server Runtime",
          installed: "Installed",
          notInstalled: "Not Installed",
          backendLabel: "Backend",
          binaryPathLabel: "Binary",
          versionLabel: "Version",
          importPathLabel: "llama-server binary path",
          importPathPlaceholder: "/Volumes/USB/llama-server",
          browseBinaryBtn: "Browse Binary",
          importBinaryBtn: "Import Runtime",
          installUrlLabel: "Verified runtime download URL (optional)",
          installUrlPlaceholder: "https://.../llama-server",
          installShaLabel: "Expected SHA-256 (optional)",
          installBtn: "Download Runtime",
          offlineInstallHint:
            "Remote runtime download is blocked in Offline Mode; import the local binary from USB or disk.",
        },
        activeModel: {
          heading: "Local Inference Engine",
          stateLabel: "State",
          modelLabel: "Active model",
          portLabel: "Endpoint",
          ctxLabel: "Context",
          ramLabel: "Est. RAM",
          speedLabel: "Throughput",
          unloadBtn: "Unload",
          noActiveModel: "No GGUF model loaded (0 MiB)",
          states: {
            unloaded: "Unloaded",
            loading: "Loading",
            ready: "Ready",
            unloading: "Unloading",
          },
        },
        ramFit: {
          green: "Good fit",
          yellow: "Tight fit",
          red: "Exceeds RAM",
          suggestedCtxHint: "Suggested ctx ≤ 8192",
          estimatedRamLabel: "Est. RAM",
        },
        localModels: {
          heading: "Installed Local GGUF Models",
          empty:
            "No local GGUF models installed yet. Download one from Discover or import a .gguf from USB.",
          loadBtn: "Load",
          loadedBadge: "Loaded",
          unloadBtn: "Unload",
          deleteBtn: "Delete",
          shaPrefix: "SHA-256",
          sourceLabels: {
            catalog: "Catalog",
            huggingface: "Hugging Face",
            usb: "USB / Local",
          },
          redConfirmTitle: "Confirm Loading Red-Fit Model (Exceeds Free RAM)",
          redConfirmDesc:
            "This model exceeds 75% of currently free RAM and may cause severe swapping or OOM on this host.",
          redConfirmCancel: "Cancel",
          redConfirmProceed: "Load Anyway",
        },
        usbImport: {
          heading: "Import .gguf from USB / Disk (100% Offline)",
          desc: "Validates the GGUF magic header and computes SHA-256 without modifying the source file on your USB.",
          browseBtn: "Browse .gguf",
          pathLabel: ".gguf file path",
          pathPlaceholder: "/Volumes/USB/qwen2.5-coder.gguf",
          displayNameLabel: "Display name (optional)",
          displayNamePlaceholder: "My local model",
          copyLabel: "Copy into managed models directory (~/.gaolda/models)",
          importBtn: "Import GGUF",
          invalidPath: "Enter or browse a valid .gguf file path.",
        },
        discover: {
          hfHeading: "Hugging Face GGUF Search",
          hfPlaceholder: "qwen2.5-coder, deepseek-coder, llama-3.2…",
          hfSearchLabel: "Search Hugging Face GGUF",
          hfSearchBtn: "Search Hugging Face",
          hfEmpty: "Enter a model name or family to search .gguf files.",
          hfNoResults: "No .gguf files matched your search query.",
          offlineBlocked:
            "Offline Mode (Fair) active: remote search and downloads are blocked. Use USB Import in Local.",
          catalogHeading: "Curated Offline-Safe Catalog",
          catalogEmpty: "No catalog entries available.",
          downloadBtn: "Download",
          installedBadge: "Installed",
          fimBadge: "FIM Tab",
          downloadsHeading: "Active Downloads",
          cancelDownloadBtn: "Cancel Download",
          downloadStates: {
            downloading: "Downloading",
            verifying: "Verifying SHA-256",
            completed: "Completed",
            failed: "Failed",
            cancelled: "Cancelled",
          },
        },
        external: {
          heading: "Local & LAN Engines (Ollama / LM Studio)",
          desc: "Auto-discovers Ollama (:11434) and LM Studio (:1234) without blocking startup. Directly compatible with DeepSeek Harness.",
          discoverBtn: "Auto-Discover",
          discovering: "Probing…",
          lanHeading: "Custom LAN Hosts",
          lanLabel: "LAN node base URL",
          lanPlaceholder: "http://192.168.1.50:11434",
          addLanBtn: "Add LAN",
          removeLanBtn: "Remove",
          lanEmpty: "No LAN hosts configured (loopback local only).",
          reachable: "Reachable",
          unreachable: "Unreachable",
          modelsAvailable: "Detected models",
          noModels: "No models advertised.",
          useForChat: "Use for Chat",
          useForAgent: "Use for Agent",
        },
        cloud: {
          heading: "Cloud APIs (OS Keychain)",
          desc: "API keys are stored encrypted exclusively in your OS Keychain — never written to SQLite or YAML.",
          presetLabel: "Provider preset",
          idLabel: "Route ID",
          providerLabel: "API Kind",
          displayNameLabel: "Display name",
          baseUrlLabel: "Base URL",
          defaultModelLabel: "Default model",
          apiKeyLabel: "API Key (OS Keychain)",
          apiKeyPlaceholder: "sk-…",
          apiKeyStoredPlaceholder: "Stored in Keychain (blank = keep)",
          promptCacheLabel: "Enable Prompt Caching (cacheRetention: long)",
          enabledLabel: "Provider enabled",
          saveBtn: "Save Provider",
          listHeading: "Configured Providers",
          emptyList: "No cloud providers configured yet.",
          keyStoredBadge: "Keychain stored",
          noKeyBadge: "No key",
          editBtn: "Edit",
          testBtn: "Test Connection",
          deleteKeyBtn: "Delete Key",
          removeProviderBtn: "Remove Provider",
          testSuccess: "Connected",
          testFailed: "Failed",
        },
        router: {
          heading: "Hybrid Router & Token Budget",
          desc: "Assign models per role (Light Chat, Agent, FIM), set context window budget, and configure idle auto-unload.",
          chatModelLabel: "Light Chat model",
          agentModelLabel: "Agent model (DSH)",
          fimModelLabel: "FIM Autocomplete model",
          autoPlaceholder: "Auto (local → Ollama/LM Studio → Cloud)",
          ctxBudgetLabel: "Context budget (tokens)",
          autoUnloadLabel: "Idle auto-unload (minutes)",
          autoUnloadHint: "0 = keep resident in RAM",
          chatLightModeLabel: "Light Chat Mode",
          chatLightModeDesc:
            "Omits heavy workspace tool schemas during lightweight chat turns to save tokens and improve TTFB.",
          saveRouterBtn: "Save Routing",
          budgetCompareHeading: "Live Comparison: Light Chat vs Agent",
          chatLightCardTitle: "Light Chat",
          agentCardTitle: "Agent Mode (8 tools)",
          systemTokensLabel: "System prompt",
          toolTokensLabel: "Tool schemas",
          totalInputLabel: "Est. input tokens",
          cacheSavingsLabel: "Est. Prompt Cache savings",
        },
      },
      rendimiento: {
        title: "Performance & RAM",
        subtitle:
          "Live Ring 1 hardware telemetry and Resource-Aware memory caps across App, Agents, and Theia.",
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
        ecoGuidance: "1 local inference slot · 1.5B–4B Q4_K_M · Lazy hibernation",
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
          "Blocks external network fetches (including DSH web-fetch) and keeps execution 100% local.",
        offlineOn: "Enabled",
        offlineOff: "Disabled",
        telemetryLabel: "0 Telemetry",
        telemetryDesc:
          "Gaolda Desktop, daemon, Theia, and DeepSeek Harness run with otel and analytics disabled.",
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
