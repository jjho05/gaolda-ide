import type { Locale, ResourceProfile } from "@gaolda/contracts";

export interface Messages {
  topbar: {
    modeTablistLabel: string;
    ideTab: string;
    ideOnlyTab: string;
    agentsTab: string;
    activeRepositoryLabel: string;
    noRepositoryOption: string;
    closeFolder: string;
    closeFolderOption: string;
    toggleSidebar: string;
    toggleBottomPanel: string;
    toggleAgentPanel: string;
    customizeLayout: string;
    layoutMenuHeading: string;
    primarySideBar: string;
    bottomPanel: string;
    secondarySideBar: string;
    extensionsQuick: string;
    commandPalette: string;
    apiKeysTooltip: string;
    clearSavedChats: string;
    openSettings: string;
    openSettingsTooltip: string;
  };
  activityBar: {
    navLabel: string;
    ideExplorer: string;
    ideOnlyExplorer: string;
    agentsChat: string;
    telemetryShield: string;
    settings: string;
  };
  commandPalette: {
    dialogLabel: string;
    placeholder: string;
    noResults: string;
    closeBtn: string;
    categories: {
      modes: string;
      workspace: string;
      panels: string;
      ai: string;
      appearance: string;
      system: string;
    };
    actions: {
      modeIde: string;
      modeIdeOnly: string;
      modeAgents: string;
      openFolder: string;
      closeFolder: string;
      switchProjectPrefix: string;
      toggleSidebar: string;
      toggleDock: string;
      openTerminals: string;
      openPreview: string;
      openSpecs: string;
      openWorktrees: string;
      openInlineEdit: string;
      openComposer: string;
      openModels: string;
      toggleTheme: string;
      toggleOffline: string;
      hibernateIde: string;
      hibernateAgents: string;
      openSettings: string;
      openOnboarding: string;
    };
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
    recentFoldersHeading: string;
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
    workspacesHeading: string;
    showMoreWorkspaces: string;
    showLessWorkspaces: string;
    extensionsCardHeading: string;
    extensionsCardTitle: string;
    extensionsCardDesc: string;
    extensionsCardBtn: string;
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
    agentDockLabel: string;
    agentDockTitle: string;
    terminalsDockTitle: string;
    contextAutoCompactLabel: string;
    contextAutoCompactTooltip: string;
    expandAgents: string;
    closeAgentDock: string;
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
      essentials: string;
      advanced: string;
      showAdvanced: string;
      hideAdvanced: string;
      editorWorkbench: string;
      gaoldaAi: string;
    };
    categories: {
      general: string;
      editor: string;
      files: string;
      modelos: string;
      agentes: string;
      extensiones: string;
      specGraph: string;
      browserPreview: string;
      rendimiento: string;
      privacidad: string;
      about: string;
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
      startupIdeOnly: string;
      startupApp: string;
      startupRemember: string;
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
      quickSetup: {
        title: string;
        desc: string;
        recommendedBadge: string;
        installBtn: string;
        installingRuntime: string;
        downloadingModel: string;
        loadingModel: string;
        readyNotice: string;
        cancelBtn: string;
        cloudBtn: string;
        offlineHint: string;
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
    about: {
      title: string;
      subtitle: string;
      appNameLabel: string;
      appNameValue: string;
      versionLabel: string;
      architectureLabel: string;
      architectureValue: string;
      licenseLabel: string;
      licenseValue: string;
      repositoryLabel: string;
      updatesHeading: string;
      updatesDesc: string;
      updatesVersionPrefix: string;
      updatesCheckBtn: string;
      updatesCheckingBtn: string;
      updatesUpToDate: string;
      updatesAvailablePrefix: string;
      updatesInstallBtn: string;
      updatesInstallingBtn: string;
      updatesReadyRestart: string;
      updatesRelaunchBtn: string;
      updatesOfflineBlocked: string;
      updatesDesktopOnly: string;
      updatesNoReleaseYet: string;
      updatesNetworkError: string;
      updatesErrorPrefix: string;
    };
  };
  m3: {
    topbarWorktreePrefix: string;
    topbarReturnMainRepo: string;
    topbarQuickEditBtn: string;
    fleet: {
      worktreesHeading: string;
      worktreesDesc: string;
      refreshBtn: string;
      taskIdLabel: string;
      taskIdPlaceholder: string;
      createWorktreeBtn: string;
      emptyWorktrees: string;
      promotedBadge: string;
      diffBtn: string;
      promoteBtn: string;
      mergeBtn: string;
      discardBtn: string;
      cleanDiff: string;
      createdNotice: string;
      mergedNotice: string;
      discardedNotice: string;
      clisHeading: string;
      clisDesc: string;
      offlineCliNote: string;
      installedBadge: string;
      missingBadge: string;
      cliModeLabel: string;
      modeStructured: string;
      modePty: string;
      cliPromptLabel: string;
      cliPromptPlaceholder: string;
      launchCliBtn: string;
      inspectLogsBtn: string;
      stopCliBtn: string;
      turnCardsTab: string;
      rawLogTab: string;
      sendInputLabel: string;
      sendInputPlaceholder: string;
      sendInputBtn: string;
    };
    extensionsTrust: {
      title: string;
      subtitle: string;
      trustHeading: string;
      trustDesc: string;
      noProjectHint: string;
      trustArtifactsLabel: string;
      grantTrustBtn: string;
      revokeTrustBtn: string;
      trustGrantedNotice: string;
      trustRevokedNotice: string;
      trustStates: {
        trusted: string;
        untrusted: string;
        stale: string;
      };
      mcpHeading: string;
      mcpDesc: string;
      importMcpBtn: string;
      importedMcpPrefix: string;
      mcpNameLabel: string;
      mcpNamePlaceholder: string;
      mcpTransportLabel: string;
      mcpTargetLabel: string;
      mcpArgsLabel: string;
      mcpArgsPlaceholder: string;
      mcpEnvKeysLabel: string;
      mcpEnvKeysPlaceholder: string;
      addMcpBtn: string;
      emptyMcp: string;
      probeToolsBtn: string;
      removeBtn: string;
      skillsHeading: string;
      skillsDesc: string;
      emptySkills: string;
      vsixHeading: string;
      vsixDesc: string;
      vsixPathLabel: string;
      browseVsixBtn: string;
      installVsixBtn: string;
      vsixInstalledPrefix: string;
      emptyVsix: string;
    };
    cursor: {
      dialogLabel: string;
      inlineTab: string;
      composerTab: string;
      closeBtn: string;
      noActiveProject: string;
      filePathLabel: string;
      startLineLabel: string;
      endLineLabel: string;
      instructionLabel: string;
      instructionPlaceholder: string;
      generateBtn: string;
      applyAcceptedBtn: string;
      rejectAllBtn: string;
      appliedHunksPrefix: string;
      composerPromptLabel: string;
      composerPromptPlaceholder: string;
      runComposerBtn: string;
      contextResolvedPrefix: string;
      applyFileBtn: string;
      appliedBadge: string;
      appliedFilePrefix: string;
    };
    terminalDeck: {
      noProjectHint: string;
      newShellBtn: string;
      notInstalledHint: string;
      isolateBranchToggle: string;
      layoutLabel: string;
      sharedBusBtn: string;
      offlineNote: string;
      emptyState: string;
      cleanDiff: string;
      diffBtn: string;
      mergeBtn: string;
      resumeBtn: string;
      stopBtn: string;
      closePaneBtn: string;
      sendInputPlaceholder: string;
      emptyBus: string;
      busInputPlaceholder: string;
      busSendBtn: string;
    };
  };
  onboarding: {
    dialogLabel: string;
    skipAll: string;
    backBtn: string;
    nextBtn: string;
    steps: {
      welcome: string;
      import: string;
      hardware: string;
      ready: string;
    };
    welcomeTitle: string;
    welcomeSubtitle: string;
    languageLabel: string;
    themeLabel: string;
    darkTheme: string;
    lightTheme: string;
    startupModeLabel: string;
    startupIde: string;
    startupIdeOnly: string;
    startupAgents: string;
    startupRemember: string;
    zeroConfigTitle: string;
    zeroConfigSubtitle: string;
    zeroConfigRecommendedBadge: string;
    zeroConfigInstallBtn: string;
    zeroConfigInstallingRuntime: string;
    zeroConfigDownloadingModel: string;
    zeroConfigLoadingModel: string;
    zeroConfigReadyNotice: string;
    zeroConfigCancelBtn: string;
    zeroConfigCloudBtn: string;
    zeroConfigEditorOnlyBtn: string;
    zeroConfigOfflineHint: string;
    importTitle: string;
    importSubtitle: string;
    scanningEditors: string;
    noEditorsDetected: string;
    detectedBadge: string;
    notInstalledBadge: string;
    optionSettings: string;
    optionKeybindings: string;
    optionExtensions: string;
    optionMcp: string;
    optionSkills: string;
    importSelectedBtn: string;
    importAndContinueBtn: string;
    skipImportBtn: string;
    importingBtn: string;
    importSuccessPrefix: string;
    hardwareTitle: string;
    hardwareSubtitle: string;
    offlineTitle: string;
    offlineDesc: string;
    detectedEnginesHeading: string;
    noEnginesDetected: string;
    readyTitle: string;
    readySubtitle: string;
    openFirstFolderBtn: string;
    enterWorkbenchBtn: string;
    relaunchHeading: string;
    relaunchDesc: string;
    relaunchBtn: string;
  };
  m4: {
    specGraph: {
      heading: string;
      desc: string;
      noProjectHint: string;
      navigatorModeBtn: string;
      dagModeBtn: string;
      dispatchReadyBtn: string;
      workersLabel: string;
      nodesLabel: string;
      edgesLabel: string;
      cycleDetectedPrefix: string;
      nodeIdLabel: string;
      nodeIdPlaceholder: string;
      nodeTitleLabel: string;
      nodeTitlePlaceholder: string;
      dependsOnLabel: string;
      dependsOnPlaceholder: string;
      createNodeBtn: string;
      createdPrefix: string;
      dispatchedPrefix: string;
      nothingToDispatch: string;
      emptySpecs: string;
      statusLabel: string;
      dependsPrefix: string;
      unblockedBadge: string;
      blockedBadge: string;
      cycleBadge: string;
    };
    browser: {
      heading: string;
      desc: string;
      stoppedBadge: string;
      offlineLoopbackNote: string;
      detectedBrowsersLabel: string;
      noBrowsersFound: string;
      localPortsLabel: string;
      noLocalPorts: string;
      scanPortsBtn: string;
      urlInputLabel: string;
      launchBtn: string;
      navigateBtn: string;
      screenshotBtn: string;
      domBtn: string;
      stopBtn: string;
      consoleTab: string;
      networkTab: string;
      domTab: string;
      emptyConsole: string;
      emptyNetwork: string;
      emptyDom: string;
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
      ideTab: "IDE + Agents",
      ideOnlyTab: "Solo IDE",
      agentsTab: "Agents",
      activeRepositoryLabel: "Repositorio activo",
      noRepositoryOption: "Sin repositorio",
      closeFolder: "Cerrar carpeta",
      closeFolderOption: "Cerrar carpeta (Inicio)",
      toggleSidebar: "Alternar barra lateral",
      toggleBottomPanel: "Alternar panel inferior (Terminal)",
      toggleAgentPanel: "Alternar panel lateral derecho",
      customizeLayout: "Personalizar diseño",
      layoutMenuHeading: "Diseño del espacio de trabajo",
      primarySideBar: "Barra lateral izquierda",
      bottomPanel: "Panel inferior (Terminal)",
      secondarySideBar: "Panel derecho (Agents / CLIs)",
      extensionsQuick: "Extensiones (Open VSX / .vsix)",
      commandPalette: "Paleta de comandos",
      apiKeysTooltip: "Claves API y Modelos",
      clearSavedChats: "Limpiar chats guardados",
      openSettings: "Abrir ajustes unificados",
      openSettingsTooltip: "Ajustes unificados (⌘,)",
    },
    activityBar: {
      navLabel: "Barra de actividad",
      ideExplorer: "IDE + Agents (⌘⌥1)",
      ideOnlyExplorer: "Solo IDE (⌘⌥2)",
      agentsChat: "Modo Agents (⌘⌥3)",
      telemetryShield: "0 Telemetría y Privacidad",
      settings: "Ajustes unificados (⌘,)",
    },
    commandPalette: {
      dialogLabel: "Paleta de comandos de Gaolda",
      placeholder: "Escribe un comando o cambia de modo, proyecto o panel…",
      noResults: "No se encontraron comandos coincidentes.",
      closeBtn: "Cerrar",
      categories: {
        modes: "Modos de trabajo",
        workspace: "Espacio de trabajo",
        panels: "Paneles y herramientas",
        ai: "IA y Modelos",
        appearance: "Apariencia y privacidad",
        system: "Sistema",
      },
      actions: {
        modeIde: "Cambiar a IDE + Agents",
        modeIdeOnly: "Cambiar a Solo IDE (sin panel de IA)",
        modeAgents: "Cambiar a Modo Agents",
        openFolder: "Abrir carpeta o repositorio…",
        closeFolder: "Cerrar carpeta actual",
        switchProjectPrefix: "Cambiar a proyecto:",
        toggleSidebar: "Alternar barra lateral / modo enfoque",
        toggleDock: "Alternar panel lateral (Agents / Herramientas)",
        openTerminals: "Abrir Terminales y CLIs paralelos",
        openPreview: "Abrir Vista previa Web",
        openSpecs: "Abrir Spec Graph (DAG)",
        openWorktrees: "Abrir Worktrees y flota de agentes",
        openInlineEdit: "Edición Inline con IA",
        openComposer: "Composer @context multi-archivo",
        openModels: "Abrir Model Hub y proveedores",
        toggleTheme: "Alternar tema Oscuro / Claro",
        toggleOffline: "Alternar Modo Offline estricto",
        hibernateIde: "Hibernar editor IDE (liberar RAM)",
        hibernateAgents: "Hibernar host de Agents (liberar RAM)",
        openSettings: "Abrir Ajustes unificados",
        openOnboarding: "Abrir asistente de bienvenida e importación",
      },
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
      offlineTooltip: "Modo Offline activo · Abrir Privacidad y Offline",
      hardwareTooltip: "Perfil activo y RAM · Abrir Rendimiento y RAM",
      localeTooltip: "Idioma activo · Abrir Ajustes generales",
      localeBadge: "ES",
    },
    ide: {
      explorerHeading: "EXPLORADOR",
      recentFoldersHeading: "RECIENTES",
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
      emptySubtitle: "Entorno nativo ligero · Editor IDE hibernado hasta abrir una carpeta",
      workspacesHeading: "Workspaces",
      showMoreWorkspaces: "Mostrar más…",
      showLessWorkspaces: "Mostrar menos",
      extensionsCardHeading: "Extensiones y Modelos",
      extensionsCardTitle: "Open VSX, .vsix y Modelos Locales",
      extensionsCardDesc:
        "Instala Antigravity, OpenCode u otras extensiones y gestiona tus modelos.",
      extensionsCardBtn: "Configurar",
      shortcutAgents: "Cambiar a Agents",
      shortcutSettings: "Ajustes unificados (Editor + Gaolda)",
      shortcutOpenFolder: "Abrir carpeta",
      hibernatedLabel: "IDE hibernado",
      hibernatedTitle: "Editor IDE hibernado",
      hibernatedBodyPrefix: "El host del editor está detenido (0 MiB de IDE RAM) para",
      wakeIde: "Despertar IDE",
      backToAgents: "Volver a Agents",
      workspaceLabel: "Espacio de trabajo Modo IDE",
      iframeTitle: "Gaolda IDE Workspace",
      hibernateIde: "Hibernar IDE",
      hydrationLabel: "Estado de hidratación del IDE",
      bootFailedTitle: "No se pudo iniciar el host IDE",
      hydratingPrefix: "Iniciando Gaolda IDE para",
      startingBackend: "Iniciando motor del editor y host de extensiones en localhost…",
      retryBoot: "Reintentar inicio",
      agentDockLabel: "Panel lateral de Gaolda Agents",
      agentDockTitle: "Agents",
      terminalsDockTitle: "Terminales / CLIs",
      contextAutoCompactLabel: "Auto-compact",
      contextAutoCompactTooltip:
        "Compactación proporcional automática activa: resume turnos viejos antes de llenar el contexto del modelo.",
      expandAgents: "Abrir Agents a pantalla completa",
      closeAgentDock: "Ocultar panel de agentes",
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
      iframeTitle: "Gaolda Agents",
      engineBadge: "Gaolda Agents · 0 Telemetría",
      bootingTitle: "Iniciando Gaolda Agents…",
      bootingDesc: "Cargando motor local de agentes sin telemetría y puente seguro en 127.0.0.1…",
      bootFailedTitle: "No se pudo iniciar el host de Agents",
      hibernatedTitle: "Host de Agents hibernado",
      hibernatedDesc:
        "El motor de agentes está detenido (0 MiB de RAM de agentes). Puedes despertarlo cuando quieras.",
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
      syncedBadge: "Sincronizado con settings.json",
      groups: {
        essentials: "Esenciales",
        advanced: "Avanzado",
        showAdvanced: "Mostrar opciones avanzadas",
        hideAdvanced: "Ocultar opciones avanzadas",
        editorWorkbench: "Editor y Workbench",
        gaoldaAi: "Gaolda IA y Modelos",
      },
      categories: {
        general: "Comúnmente usados",
        editor: "Editor de texto",
        files: "Archivos, Terminal y Git",
        modelos: "Modelos (Model Hub)",
        agentes: "Agentes",
        extensiones: "MCP, Skills y Extensiones",
        specGraph: "Spec Graph (DAG)",
        browserPreview: "Vista previa Web",
        rendimiento: "Rendimiento y RAM",
        privacidad: "Privacidad y Offline",
        about: "Acerca de",
      },
      general: {
        title: "General",
        subtitle:
          "Preferencias de Gaolda y ajustes clave del editor directamente aquí, sin cambiar de vista.",
        localeLabel: "Idioma / Language",
        localeDesc: "Sincroniza el idioma de la interfaz de Gaolda y del editor.",
        localeEs: "Español",
        localeEn: "English",
        themeLabel: "Tema / Theme",
        themeDesc:
          "Tema oscuro (Gaolda Dark) o claro (Gaolda Light), sincronizado entre el editor y los agentes.",
        themeDark: "Gaolda Dark",
        themeLight: "Gaolda Light",
        startupModeLabel: "Modo inicial",
        startupModeDesc: "Superficie predeterminada al iniciar Gaolda IDE.",
        startupIde: "IDE + Agents",
        startupIdeOnly: "Solo IDE (sin IA)",
        startupApp: "Agents",
        startupRemember: "Recordar última vista",
        commonEditorHeading: "Editor de texto y archivos (settings.json)",
        commonEditorSubtitle:
          "Cada cambio se guarda atómicamente en settings.json preservando tus extensiones.",
        keybindingsShortcutLabel: "Atajos de teclado del editor (keybindings.json)",
      },
      editor: {
        title: "Editor de texto",
        subtitle: "Ajustes compatibles con VS Code escritos directamente en settings.json.",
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
        title: "Agentes",
        subtitle: "Motor local de agentes de Gaolda sin telemetría ni cuentas obligatorias.",
        engineHeading: "Estado del host de Agentes",
        engineName: "Gaolda Agents Engine",
        engineDesc:
          "Corre localmente en 127.0.0.1 detrás de un puente autenticado con token de sesión de 256 bits.",
        statusLabel: "Estado actual",
        workspaceLabel: "Directorio activo",
        telemetryLabel: "Aislamiento y privacidad",
        telemetryValue:
          "Telemetría, analítica, cuentas obligatorias y recomendaciones externas desactivadas",
        wakeButton: "Despertar Agents",
        hibernateButton: "Hibernar Agents",
        clisHeading: "Orquestación con los 5 CLIs y Worktrees",
        clisDesc:
          "Claude Code, OpenCode, Codex CLI, Gemini CLI y Pi se integran con políticas de worktree y Trust Grant en los siguientes hitos.",
      },
      modelos: {
        title: "Modelos (Model Hub)",
        subtitle:
          "Inferencia local GGUF, catálogo y Hugging Face, importación USB, Ollama/LM Studio, bóveda Keychain y presupuesto de tokens.",
        refreshHardware: "Actualizar hardware",
        readinessHeading: "Capacidad detectada del equipo",
        systemRam: "RAM total del sistema",
        freeRam: "RAM libre actual",
        gpuBackend: "Backend GPU",
        activeProfile: "Perfil activo",
        ideBudget: "Presupuesto App / IDE",
        openPerformanceBtn: "Ajustar perfil",
        offlineBannerTitle: "Modo Offline activo",
        offlineBannerDesc:
          "La búsqueda en Hugging Face, descargas remotas, hosts LAN y proveedores Cloud están bloqueados. Importa GGUF/runtime por USB o usa modelos y Ollama/LM Studio locales.",
        tabs: {
          tablistLabel: "Secciones del Model Hub",
          local: "Locales (GGUF)",
          discover: "Descubrir (Catálogo y HF)",
          external: "Ollama / LM Studio",
          cloud: "APIs Cloud y Caché",
        },
        quickSetup: {
          title: "Configuración 1-Clic de IA Local (sin Ollama)",
          desc: "Gaolda incluye soporte nativo para llama-server: instala el motor y el modelo recomendado para tu RAM en un solo clic.",
          recommendedBadge: "Recomendado para tu equipo",
          installBtn: "Instalar IA local recomendada",
          installingRuntime: "Instalando motor llama-server verificado…",
          downloadingModel: "Descargando modelo GGUF verificado…",
          loadingModel: "Cargando modelo en RAM…",
          readyNotice: "¡IA local lista y activa!",
          cancelBtn: "Cancelar",
          cloudBtn: "Usar API Key (Cloud)",
          offlineHint: "Modo Offline activo: importa el binario y un .gguf desde USB abajo.",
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
            "Modo Offline activo: búsqueda y descargas remotas bloqueadas. Usa Importar GGUF en Locales.",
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
          desc: "Autodetecta Ollama (:11434) y LM Studio (:1234) sin bloquear el arranque. Compatibles directamente con Gaolda Agents.",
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
          agentModelLabel: "Modelo para Agente",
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
          "Métricas de hardware en vivo y límites de memoria adaptativos entre Agents y el editor IDE.",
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
        offlineLabel: "Modo Offline",
        offlineDesc:
          "Bloquea peticiones de red externas (incluyendo búsqueda web de agentes) y trabaja 100% local.",
        offlineOn: "Activado",
        offlineOff: "Desactivado",
        telemetryLabel: "0 Telemetría",
        telemetryDesc:
          "Gaolda IDE, el servicio local, el editor y el motor de agentes operan con telemetría y analítica completamente desactivadas.",
        telemetryVerified: "Verificado · 0 conexiones de telemetría",
      },
      about: {
        title: "Acerca de Gaolda IDE",
        subtitle:
          "Información de versión, arquitectura local-first con cero telemetría y actualizaciones firmadas.",
        appNameLabel: "Aplicación",
        appNameValue: "Gaolda IDE (Desktop Local-First)",
        versionLabel: "Versión instalada",
        architectureLabel: "Privacidad y arquitectura",
        architectureValue: "Local-first · 0 telemetría · Firmado con Minisign",
        licenseLabel: "Licencia",
        licenseValue: "MIT / Apache-2.0",
        repositoryLabel: "Repositorio oficial",
        updatesHeading: "Actualizaciones de Gaolda IDE",
        updatesDesc:
          "Busca versiones firmadas en GitHub Releases. Bloqueado automáticamente cuando el Modo Offline está activo.",
        updatesVersionPrefix: "Versión actual",
        updatesCheckBtn: "Buscar actualizaciones",
        updatesCheckingBtn: "Buscando…",
        updatesUpToDate: "Gaolda IDE ya está actualizado.",
        updatesAvailablePrefix: "Nueva versión disponible",
        updatesInstallBtn: "Descargar e instalar",
        updatesInstallingBtn: "Instalando…",
        updatesReadyRestart: "Actualización instalada. Reinicia para aplicar la nueva versión.",
        updatesRelaunchBtn: "Reiniciar Gaolda IDE",
        updatesOfflineBlocked: "Modo Offline activo: desactívalo para buscar actualizaciones.",
        updatesDesktopOnly:
          "Las actualizaciones automáticas solo están disponibles en la app de escritorio.",
        updatesNoReleaseYet:
          "Aún no hay ningún lanzamiento publicado en GitHub Releases (latest.json). Cuando publiques un tag v*, aquí aparecerán las actualizaciones.",
        updatesNetworkError:
          "No se pudo conectar con GitHub Releases. Revisa tu conexión a internet o activa el Modo Offline si trabajas sin red.",
        updatesErrorPrefix: "No se pudo verificar actualizaciones",
      },
    },
    m3: {
      topbarWorktreePrefix: "Worktree",
      topbarReturnMainRepo: "Volver al repo principal",
      topbarQuickEditBtn: "Editar / Composer (⌘⌥K)",
      fleet: {
        worktreesHeading: "Worktrees multi-repo",
        worktreesDesc:
          "Crea ramas aisladas en .gaolda/worktrees, revisa el diff consolidado o promueve un worktree al editor IDE.",
        refreshBtn: "Actualizar",
        taskIdLabel: "ID de tarea para worktree",
        taskIdPlaceholder: "feat-auth-fix",
        createWorktreeBtn: "Crear worktree",
        emptyWorktrees: "Sin worktrees activos para este repositorio.",
        promotedBadge: "Activo en IDE",
        diffBtn: "Ver diff",
        promoteBtn: "Abrir en IDE",
        mergeBtn: "Merge (Squash)",
        discardBtn: "Descartar",
        cleanDiff: "Sin cambios pendientes en este worktree.",
        createdNotice: "Worktree creado:",
        mergedNotice: "Worktree fusionado en la rama base.",
        discardedNotice: "Worktree descartado y rama limpiada.",
        clisHeading: "Adaptador universal de CLIs externos",
        clisDesc:
          "Orquesta Claude Code, OpenCode, Codex CLI, Pi y Gemini CLI en modo Turn Cards estructurado o terminal PTY.",
        offlineCliNote: "Modo Offline activo: claves cloud removidas del entorno",
        installedBadge: "Instalado",
        missingBadge: "No encontrado",
        cliModeLabel: "Modo de ejecución CLI",
        modeStructured: "Turn Cards (JSON)",
        modePty: "Terminal PTY",
        cliPromptLabel: "Instrucción inicial para CLI",
        cliPromptPlaceholder: "Describe la tarea para el CLI en el worktree…",
        launchCliBtn: "Iniciar CLI",
        inspectLogsBtn: "Ver salida",
        stopCliBtn: "Detener",
        turnCardsTab: "Turn Cards",
        rawLogTab: "Log crudo / PTY",
        sendInputLabel: "Enviar entrada a la sesión",
        sendInputPlaceholder: "Escribe entrada interactiva…",
        sendInputBtn: "Enviar",
      },
      extensionsTrust: {
        title: "MCP, Skills y Extensiones",
        subtitle:
          "Control de confianza por repositorio (SHA-256), servidores MCP, catálogo SKILL.md e instalación offline de .vsix.",
        trustHeading: "Confianza del repositorio (Trust Grant)",
        trustDesc:
          "Bloquea la ejecución de MCPs, hooks y scripts de SKILL.md del repositorio hasta tu aprobación explícita.",
        noProjectHint:
          "Registra o selecciona un repositorio para gestionar su estado de confianza.",
        trustArtifactsLabel: "Artefactos sensibles detectados",
        grantTrustBtn: "Confiar en repositorio",
        revokeTrustBtn: "Revocar confianza",
        trustGrantedNotice: "Confianza aprobada para la huella SHA-256 actual.",
        trustRevokedNotice: "Confianza revocada.",
        trustStates: {
          trusted: "Confiable",
          untrusted: "Sin aprobar",
          stale: "Modificado (requiere re-aprobar)",
        },
        mcpHeading: "Servidores MCP",
        mcpDesc: "Administra servidores stdio/HTTP/SSE o importa configuraciones existentes.",
        importMcpBtn: "Importar Claude / Cursor / VS Code",
        importedMcpPrefix: "Servidores MCP importados:",
        mcpNameLabel: "Nombre del servidor MCP",
        mcpNamePlaceholder: "github-tools",
        mcpTransportLabel: "Transporte MCP",
        mcpTargetLabel: "Comando o URL MCP",
        mcpArgsLabel: "Argumentos MCP (opcional)",
        mcpArgsPlaceholder: "-y @modelcontextprotocol/server-filesystem .",
        mcpEnvKeysLabel: "Variables de entorno (solo nombres)",
        mcpEnvKeysPlaceholder: "GITHUB_TOKEN, API_KEY",
        addMcpBtn: "Agregar MCP",
        emptyMcp: "No hay servidores MCP registrados todavía.",
        probeToolsBtn: "Listar herramientas",
        removeBtn: "Quitar",
        skillsHeading: "Skills portables (SKILL.md)",
        skillsDesc: "Skills descubiertas en el repositorio actual y en ~/.gaolda/skills.",
        emptySkills: "No se detectaron archivos SKILL.md.",
        vsixHeading: "Extensiones .vsix offline",
        vsixDesc:
          "Instala paquetes .vsix locales sin conexión validando firma ZIP, manifiesto y protección anti-traversal.",
        vsixPathLabel: "Ruta del archivo .vsix",
        browseVsixBtn: "Seleccionar .vsix",
        installVsixBtn: "Instalar .vsix",
        vsixInstalledPrefix: "Extensión instalada:",
        emptyVsix: "Sin extensiones .vsix instaladas offline.",
      },
      cursor: {
        dialogLabel: "Edición Inline y Composer",
        inlineTab: "Edición Inline (⌘⌥K)",
        composerTab: "Composer @context (⌘⌥I)",
        closeBtn: "Cerrar",
        noActiveProject: "Abre o registra un repositorio primero para editar archivos.",
        filePathLabel: "Ruta relativa del archivo",
        startLineLabel: "Línea inicio",
        endLineLabel: "Línea fin",
        instructionLabel: "Instrucción de edición",
        instructionPlaceholder: "Refactoriza esta función para validar entrada…",
        generateBtn: "Generar diff",
        applyAcceptedBtn: "Aplicar bloques aceptados",
        rejectAllBtn: "Descartar",
        appliedHunksPrefix: "Bloques aplicados:",
        composerPromptLabel: "Instrucción de Composer con @context",
        composerPromptPlaceholder: "Usa @file:ruta @symbol:nombre @git para planear cambios…",
        runComposerBtn: "Generar plan",
        contextResolvedPrefix: "Contexto resuelto:",
        applyFileBtn: "Aplicar archivo",
        appliedBadge: "Aplicado",
        appliedFilePrefix: "Archivo actualizado:",
      },
      terminalDeck: {
        noProjectHint: "Abre o registra una carpeta para lanzar terminales y CLIs paralelos.",
        newShellBtn: "Terminal",
        notInstalledHint: "No instalado en PATH",
        isolateBranchToggle: "Rama aislada (Worktree)",
        layoutLabel: "Distribución de terminales",
        sharedBusBtn: "Bus compartido",
        offlineNote: "Modo Offline activo: claves API cloud limpiadas del entorno de terminales.",
        emptyState:
          "Lanza una terminal interactiva o cualquier CLI detectado (OpenCode, Claude, Codex, Gemini, Pi, AGY) en 1 clic.",
        cleanDiff: "Sin cambios pendientes en este worktree.",
        diffBtn: "Diff",
        mergeBtn: "Merge",
        resumeBtn: "Reanudar",
        stopBtn: "Detener",
        closePaneBtn: "Cerrar panel",
        sendInputPlaceholder: "Enviar comando a esta terminal…",
        emptyBus: "Sin mensajes en .gaolda/bus/messages.jsonl todavía.",
        busInputPlaceholder: "Publicar nota de coordinación al bus compartido…",
        busSendBtn: "Publicar",
      },
    },
    onboarding: {
      dialogLabel: "Asistente de bienvenida de Gaolda IDE",
      skipAll: "Omitir asistente",
      backBtn: "Atrás",
      nextBtn: "Continuar",
      steps: {
        welcome: "Bienvenida",
        import: "Importar",
        hardware: "Sistema",
        ready: "Listo",
      },
      welcomeTitle: "Bienvenido a Gaolda IDE",
      welcomeSubtitle:
        "Entorno agéntico local-first con cero telemetría. Configura tu apariencia en segundos.",
      languageLabel: "Idioma",
      themeLabel: "Tema visual",
      darkTheme: "Gaolda Dark",
      lightTheme: "Gaolda Light",
      startupModeLabel: "Vista al iniciar",
      startupIde: "IDE + Agents",
      startupIdeOnly: "Solo IDE",
      startupAgents: "Agents",
      startupRemember: "Recordar última",
      zeroConfigTitle: "¿Sin Ollama ni API Key todavía? Empezar en 1 clic",
      zeroConfigSubtitle:
        "No necesitas instalar Ollama ni tocar la terminal. Elige cómo quieres trabajar hoy:",
      zeroConfigRecommendedBadge: "Recomendado para tu RAM",
      zeroConfigInstallBtn: "Instalar IA local recomendada",
      zeroConfigInstallingRuntime: "Paso 1/3 · Instalando motor llama-server verificado…",
      zeroConfigDownloadingModel: "Paso 2/3 · Descargando modelo GGUF…",
      zeroConfigLoadingModel: "Paso 3/3 · Cargando modelo en memoria…",
      zeroConfigReadyNotice: "¡Listo! Tu modelo local ya está instalado y corriendo en 127.0.0.1.",
      zeroConfigCancelBtn: "Cancelar descarga",
      zeroConfigCloudBtn: "Pegar API Key (Cloud)",
      zeroConfigEditorOnlyBtn: "Seguir solo como Editor",
      zeroConfigOfflineHint:
        "Modo Offline activo: puedes seguir solo como Editor o importar un .gguf desde USB en Modelos.",
      importTitle: "Importar desde tu editor actual",
      importSubtitle:
        "Trae tus ajustes, atajos, extensiones compatibles, servidores MCP (sin secretos crudos) y skills desde Antigravity, VS Code, Cursor o Windsurf.",
      scanningEditors: "Detectando editores instalados en tu equipo…",
      noEditorsDetected:
        "No detectamos configuraciones previas de otros editores. Puedes empezar limpio.",
      detectedBadge: "Detectado",
      notInstalledBadge: "No encontrado",
      optionSettings: "Ajustes del editor (fuente, tabSize, autoSave, wordWrap)",
      optionKeybindings: "Atajos de teclado (keybindings)",
      optionExtensions: "Extensiones compatibles (omite extensiones propietarias)",
      optionMcp: "Servidores MCP (limpia secretos, conserva solo nombres de env)",
      optionSkills: "Skills portables (SKILL.md)",
      importSelectedBtn: "Importar seleccionados",
      importAndContinueBtn: "Importar y continuar",
      skipImportBtn: "Omitir importación",
      importingBtn: "Importando…",
      importSuccessPrefix: "Importación completada:",
      hardwareTitle: "Hardware, Privacidad y Motores",
      hardwareSubtitle:
        "Gaolda adapta el presupuesto de RAM a tu equipo y detecta tus proveedores locales y CLIs.",
      offlineTitle: "Modo Offline estricto",
      offlineDesc: "Bloquea descargas y endpoints remotos. 0 telemetría siempre garantizada.",
      detectedEnginesHeading: "Proveedores locales y CLIs listos",
      noEnginesDetected:
        "Aún no se detectan motores locales ni CLIs en PATH (puedes agregarlos luego en Modelos).",
      readyTitle: "¡Todo listo para construir!",
      readySubtitle:
        "Tu configuración quedó guardada. Abre tu primera carpeta o entra directo al espacio de trabajo.",
      openFirstFolderBtn: "+ Abrir carpeta y empezar",
      enterWorkbenchBtn: "Entrar a Gaolda IDE",
      relaunchHeading: "Asistente de bienvenida e importación",
      relaunchDesc:
        "Vuelve a abrir el asistente para importar ajustes, extensiones, MCPs o skills desde Antigravity, VS Code, Cursor o Windsurf.",
      relaunchBtn: "Abrir asistente / Importar configuración",
    },
    m4: {
      specGraph: {
        heading: "Spec Graph Dual (Navegador + DAG Ejecutable)",
        desc: "Fuente única en .gaolda/specs/*.md con sincronización bidireccional Markdown, detección de ciclos y despacho por perfil.",
        noProjectHint: "Abre o registra un repositorio para visualizar y ejecutar su Spec Graph.",
        navigatorModeBtn: "Navegador",
        dagModeBtn: "DAG Ejecutable",
        dispatchReadyBtn: "Despachar listos",
        workersLabel: "Workers",
        nodesLabel: "nodos",
        edgesLabel: "aristas",
        cycleDetectedPrefix: "Ciclo detectado (ejecución bloqueada):",
        nodeIdLabel: "ID de spec",
        nodeIdPlaceholder: "spec-api",
        nodeTitleLabel: "Título de spec",
        nodeTitlePlaceholder: "Implementar capa API",
        dependsOnLabel: "Depende de (IDs separados por coma)",
        dependsOnPlaceholder: "spec-schema",
        createNodeBtn: "+ Crear spec",
        createdPrefix: "Spec creada:",
        dispatchedPrefix: "Nodos despachados:",
        nothingToDispatch: "No hay nodos desbloqueados pendientes para despachar.",
        emptySpecs: "Aún no hay archivos en .gaolda/specs/*.md.",
        statusLabel: "Estado de",
        dependsPrefix: "Depende de",
        unblockedBadge: "Desbloqueado",
        blockedBadge: "Bloqueado",
        cycleBadge: "Ciclo",
      },
      browser: {
        heading: "Vista previa Web bajo demanda (CDP)",
        desc: "Conecta sobre Chrome, Edge, Brave o Chromium del sistema (0 MiB en reposo, sin empaquetar navegador extra).",
        stoppedBadge: "Detenido · 0 MiB",
        offlineLoopbackNote: "Solo localhost (Offline)",
        detectedBrowsersLabel: "Navegadores detectados",
        noBrowsersFound: "No se detectó Chrome, Edge, Brave ni Chromium.",
        localPortsLabel: "Puertos locales detectados",
        noLocalPorts: "Ningún servidor local escuchando todavía.",
        scanPortsBtn: "Escanear puertos",
        urlInputLabel: "URL de vista previa",
        launchBtn: "Iniciar vista previa",
        navigateBtn: "Navegar",
        screenshotBtn: "Captura",
        domBtn: "DOM",
        stopBtn: "Detener",
        consoleTab: "Consola",
        networkTab: "Red",
        domTab: "DOM",
        emptyConsole: "Sin mensajes de consola todavía.",
        emptyNetwork: "Sin solicitudes de red registradas todavía.",
        emptyDom: "Pulsa DOM con el navegador activo para inspeccionar la página.",
      },
    },
    errors: {
      invalidProjectPayload: "El daemon devolvió un payload de proyecto inválido.",
    },
  },
  en: {
    topbar: {
      modeTablistLabel: "Workspace mode",
      ideTab: "IDE + Agents",
      ideOnlyTab: "IDE Only",
      agentsTab: "Agents",
      activeRepositoryLabel: "Active repository",
      noRepositoryOption: "No repository",
      closeFolder: "Close Folder",
      closeFolderOption: "Close Folder (Welcome)",
      toggleSidebar: "Toggle Sidebar",
      toggleBottomPanel: "Toggle Bottom Panel (Terminal)",
      toggleAgentPanel: "Toggle Secondary Side Bar",
      customizeLayout: "Customize Layout",
      layoutMenuHeading: "Workbench Layout",
      primarySideBar: "Primary Side Bar",
      bottomPanel: "Bottom Panel (Terminal)",
      secondarySideBar: "Secondary Side Bar (Agents / CLIs)",
      extensionsQuick: "Extensions (Open VSX / .vsix)",
      commandPalette: "Command Palette",
      apiKeysTooltip: "API Keys & Models",
      clearSavedChats: "Clear saved chats",
      openSettings: "Open Unified Settings",
      openSettingsTooltip: "Unified Settings (⌘,)",
    },
    activityBar: {
      navLabel: "Activity Bar",
      ideExplorer: "IDE + Agents (⌘⌥1)",
      ideOnlyExplorer: "IDE Only (⌘⌥2)",
      agentsChat: "Agents Mode (⌘⌥3)",
      telemetryShield: "0-Telemetry & Privacy",
      settings: "Unified Settings (⌘,)",
    },
    commandPalette: {
      dialogLabel: "Gaolda Command Palette",
      placeholder: "Type a command or switch mode, project, or panel…",
      noResults: "No matching commands found.",
      closeBtn: "Close",
      categories: {
        modes: "Workspace Modes",
        workspace: "Workspace",
        panels: "Panels & Tools",
        ai: "AI & Models",
        appearance: "Appearance & Privacy",
        system: "System",
      },
      actions: {
        modeIde: "Switch to IDE + Agents",
        modeIdeOnly: "Switch to IDE Only (no AI dock)",
        modeAgents: "Switch to Agents Mode",
        openFolder: "Open Folder or Repository…",
        closeFolder: "Close Current Folder",
        switchProjectPrefix: "Switch to project:",
        toggleSidebar: "Toggle Sidebar / Focus Mode",
        toggleDock: "Toggle Side Panel (Agents / Tools)",
        openTerminals: "Open Parallel Terminals & CLIs",
        openPreview: "Open Browser Preview",
        openSpecs: "Open Spec Graph (DAG)",
        openWorktrees: "Open Worktrees & Agent Fleet",
        openInlineEdit: "AI Inline Edit",
        openComposer: "Multi-File @context Composer",
        openModels: "Open Model Hub & Providers",
        toggleTheme: "Toggle Dark / Light Theme",
        toggleOffline: "Toggle Strict Offline Mode",
        hibernateIde: "Hibernate IDE Editor (free RAM)",
        hibernateAgents: "Hibernate Agents Host (free RAM)",
        openSettings: "Open Unified Settings",
        openOnboarding: "Open Welcome Setup & Editor Import",
      },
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
      offlineTooltip: "Offline Mode active · Open Privacy & Offline",
      hardwareTooltip: "Active profile & RAM · Open Performance & RAM",
      localeTooltip: "Active language · Open General Settings",
      localeBadge: "EN",
    },
    ide: {
      explorerHeading: "EXPLORER",
      recentFoldersHeading: "RECENT",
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
      emptySubtitle:
        "Lightweight native workbench · IDE editor hibernated until a folder is opened",
      workspacesHeading: "Workspaces",
      showMoreWorkspaces: "Show More…",
      showLessWorkspaces: "Show Less",
      extensionsCardHeading: "Extensions & Models",
      extensionsCardTitle: "Open VSX, .vsix & Local Models",
      extensionsCardDesc:
        "Install Antigravity, OpenCode, or other extensions and manage local AI models.",
      extensionsCardBtn: "Configure",
      shortcutAgents: "Switch to Agents",
      shortcutSettings: "Unified Settings (Editor + Gaolda)",
      shortcutOpenFolder: "Open Folder",
      hibernatedLabel: "IDE hibernated state",
      hibernatedTitle: "IDE Editor Hibernated",
      hibernatedBodyPrefix: "The editor host is stopped (0 MiB IDE RAM) for",
      wakeIde: "Wake IDE",
      backToAgents: "Back to Agents",
      workspaceLabel: "IDE Mode Workspace",
      iframeTitle: "Gaolda IDE Workspace",
      hibernateIde: "Hibernate IDE",
      hydrationLabel: "IDE hydration status",
      bootFailedTitle: "IDE Host Failed to Start",
      hydratingPrefix: "Starting Gaolda IDE for",
      startingBackend: "Starting lazy IDE engine and extensions host on localhost…",
      retryBoot: "Retry Boot",
      agentDockLabel: "Gaolda Agents side panel",
      agentDockTitle: "Agents",
      terminalsDockTitle: "Terminals / CLIs",
      contextAutoCompactLabel: "Auto-compact",
      contextAutoCompactTooltip:
        "Automatic proportional context compaction is active: summarizes older turns before hitting the model's context limit.",
      expandAgents: "Open Agents full screen",
      closeAgentDock: "Hide agent panel",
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
      iframeTitle: "Gaolda Agents",
      engineBadge: "Gaolda Agents · 0 Telemetry",
      bootingTitle: "Starting Gaolda Agents…",
      bootingDesc:
        "Booting local telemetry-free agents engine and secure 127.0.0.1 loopback gateway…",
      bootFailedTitle: "Agents Host Failed to Start",
      hibernatedTitle: "Agents Host Hibernated",
      hibernatedDesc:
        "The agents engine is stopped (0 MiB agent RAM). Wake it whenever you want to launch a thread.",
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
      syncedBadge: "Synced with settings.json",
      groups: {
        essentials: "Essentials",
        advanced: "Advanced",
        showAdvanced: "Show advanced settings",
        hideAdvanced: "Hide advanced settings",
        editorWorkbench: "Editor & Workbench",
        gaoldaAi: "Gaolda AI & Models",
      },
      categories: {
        general: "Commonly Used",
        editor: "Text Editor",
        files: "Files, Terminal & Git",
        modelos: "Models (Model Hub)",
        agentes: "Agents",
        extensiones: "MCP, Skills & Extensions",
        specGraph: "Spec Graph (DAG)",
        browserPreview: "Browser Preview",
        rendimiento: "Performance & RAM",
        privacidad: "Privacy & Offline",
        about: "About",
      },
      general: {
        title: "General",
        subtitle: "Gaolda preferences and core editor settings right here in one unified view.",
        localeLabel: "Idioma / Language",
        localeDesc: "Synchronizes the Gaolda workbench UI and editor locale.",
        localeEs: "Español",
        localeEn: "English",
        themeLabel: "Theme",
        themeDesc:
          "Dark theme (Gaolda Dark) or light theme (Gaolda Light), synced across editor and agents.",
        themeDark: "Gaolda Dark",
        themeLight: "Gaolda Light",
        startupModeLabel: "Startup mode",
        startupModeDesc: "Default surface shown when launching Gaolda IDE.",
        startupIde: "IDE + Agents",
        startupIdeOnly: "IDE Only (no AI)",
        startupApp: "Agents",
        startupRemember: "Remember last view",
        commonEditorHeading: "Text Editor & Files (settings.json)",
        commonEditorSubtitle:
          "Every edit atomically updates settings.json while preserving extension settings.",
        keybindingsShortcutLabel: "Editor Keyboard Shortcuts (keybindings.json)",
      },
      editor: {
        title: "Text Editor",
        subtitle: "VS Code-compatible editor settings written directly to settings.json.",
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
        title: "Agents",
        subtitle: "Gaolda local agents engine with zero telemetry and zero mandatory accounts.",
        engineHeading: "Agents Host Status",
        engineName: "Gaolda Agents Engine",
        engineDesc:
          "Runs strictly on 127.0.0.1 behind an authenticated 256-bit loopback embed gateway.",
        statusLabel: "Current state",
        workspaceLabel: "Active directory",
        telemetryLabel: "Isolation & Privacy",
        telemetryValue:
          "Telemetry, analytics, mandatory accounts, and external recommendations disabled",
        wakeButton: "Wake Agents",
        hibernateButton: "Hibernate Agents",
        clisHeading: "5 External CLIs & Worktree Orchestration",
        clisDesc:
          "Claude Code, OpenCode, Codex CLI, Gemini CLI, and Pi integrate with Git worktrees and Trust Grant in upcoming milestones.",
      },
      modelos: {
        title: "Models (Model Hub)",
        subtitle:
          "Local GGUF inference, catalog & Hugging Face search, USB import, Ollama/LM Studio, Keychain cloud vault, and token budgets.",
        refreshHardware: "Refresh Hardware",
        readinessHeading: "Detected Host Readiness",
        systemRam: "Total System RAM",
        freeRam: "Free System RAM",
        gpuBackend: "GPU Backend",
        activeProfile: "Active Profile",
        ideBudget: "App / IDE Budget",
        openPerformanceBtn: "Adjust Profile",
        offlineBannerTitle: "Offline Mode active",
        offlineBannerDesc:
          "Hugging Face search, remote downloads, LAN hosts, and Cloud providers are blocked. Import GGUF/runtime via USB or use local models & loopback Ollama/LM Studio.",
        tabs: {
          tablistLabel: "Model Hub sections",
          local: "Local (GGUF)",
          discover: "Discover (Catalog & HF)",
          external: "Ollama / LM Studio",
          cloud: "Cloud APIs & Cache",
        },
        quickSetup: {
          title: "1-Click Local AI Setup (No Ollama Needed)",
          desc: "Gaolda runs llama-server natively: install the verified engine and recommended coding model for your RAM in one click.",
          recommendedBadge: "Recommended for your hardware",
          installBtn: "Install Recommended Local AI",
          installingRuntime: "Installing verified llama-server runtime…",
          downloadingModel: "Downloading verified GGUF model…",
          loadingModel: "Loading model into RAM…",
          readyNotice: "Local AI is installed and ready!",
          cancelBtn: "Cancel",
          cloudBtn: "Use Cloud API Key",
          offlineHint: "Offline Mode active: import the runtime binary and a .gguf from USB below.",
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
            "Offline Mode active: remote search and downloads are blocked. Use USB Import in Local.",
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
          desc: "Auto-discovers Ollama (:11434) and LM Studio (:1234) without blocking startup. Directly compatible with Gaolda Agents.",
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
          agentModelLabel: "Agent model",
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
          "Live hardware metrics and adaptive memory limits across Agents and the IDE editor.",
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
        offlineLabel: "Offline Mode",
        offlineDesc:
          "Blocks external network fetches (including agent web-fetch) and keeps execution 100% local.",
        offlineOn: "Enabled",
        offlineOff: "Disabled",
        telemetryLabel: "0 Telemetry",
        telemetryDesc:
          "Gaolda IDE, local service, editor, and agents engine run with telemetry and analytics completely disabled.",
        telemetryVerified: "Verified · Zero telemetry connections",
      },
      about: {
        title: "About Gaolda IDE",
        subtitle:
          "Installed version info, telemetry-free local-first architecture, license, and signed updates.",
        appNameLabel: "Application",
        appNameValue: "Gaolda IDE (Local-First Desktop)",
        versionLabel: "Installed version",
        architectureLabel: "Privacy & Architecture",
        architectureValue: "Local-first · Zero telemetry · Minisign signed",
        licenseLabel: "License",
        licenseValue: "MIT / Apache-2.0",
        repositoryLabel: "Official repository",
        updatesHeading: "Gaolda IDE Updates",
        updatesDesc:
          "Check signed releases on GitHub Releases. Automatically blocked when Offline Mode is active.",
        updatesVersionPrefix: "Current version",
        updatesCheckBtn: "Check for Updates",
        updatesCheckingBtn: "Checking…",
        updatesUpToDate: "Gaolda IDE is up to date.",
        updatesAvailablePrefix: "Update available",
        updatesInstallBtn: "Download & Install",
        updatesInstallingBtn: "Installing…",
        updatesReadyRestart: "Update installed. Restart Gaolda IDE to apply the new version.",
        updatesRelaunchBtn: "Restart Gaolda IDE",
        updatesOfflineBlocked: "Offline Mode active: disable Offline Mode to check for updates.",
        updatesDesktopOnly: "Automatic updates are only available inside the desktop app.",
        updatesNoReleaseYet:
          "No published release manifest (latest.json) exists on GitHub Releases yet. Updates will appear once a signed v* release is published.",
        updatesNetworkError:
          "Could not reach GitHub Releases. Check your internet connection or enable Offline Mode if working offline.",
        updatesErrorPrefix: "Failed to check for updates",
      },
    },
    m3: {
      topbarWorktreePrefix: "Worktree",
      topbarReturnMainRepo: "Return to main repo",
      topbarQuickEditBtn: "Edit / Composer (⌘⌥K)",
      fleet: {
        worktreesHeading: "Multi-Repo Worktrees",
        worktreesDesc:
          "Create isolated branches under .gaolda/worktrees, inspect consolidated diffs, or promote any worktree to the live IDE.",
        refreshBtn: "Refresh",
        taskIdLabel: "Worktree task ID",
        taskIdPlaceholder: "feat-auth-fix",
        createWorktreeBtn: "Create Worktree",
        emptyWorktrees: "No active worktrees for this repository.",
        promotedBadge: "Hot in IDE",
        diffBtn: "View Diff",
        promoteBtn: "Open in IDE",
        mergeBtn: "Merge (Squash)",
        discardBtn: "Discard",
        cleanDiff: "No pending changes in this worktree.",
        createdNotice: "Worktree created:",
        mergedNotice: "Worktree merged into base branch.",
        discardedNotice: "Worktree discarded and branch cleaned up.",
        clisHeading: "Universal External CLI Adapter",
        clisDesc:
          "Orchestrate Claude Code, OpenCode, Codex CLI, Pi, and Gemini CLI with structured Turn Cards or live PTY.",
        offlineCliNote: "Offline Mode active: cloud keys scrubbed from env",
        installedBadge: "Installed",
        missingBadge: "Not Found",
        cliModeLabel: "CLI execution mode",
        modeStructured: "Turn Cards (JSON)",
        modePty: "Interactive PTY",
        cliPromptLabel: "Initial CLI prompt",
        cliPromptPlaceholder: "Describe the task for the CLI inside the worktree…",
        launchCliBtn: "Launch CLI",
        inspectLogsBtn: "Inspect Output",
        stopCliBtn: "Stop",
        turnCardsTab: "Turn Cards",
        rawLogTab: "Raw Log / PTY",
        sendInputLabel: "Send session input",
        sendInputPlaceholder: "Type interactive input…",
        sendInputBtn: "Send",
      },
      extensionsTrust: {
        title: "MCP, Skills & Extensions",
        subtitle:
          "SHA-256 Repository Trust Grant, MCP servers, portable SKILL.md catalog, and offline .vsix installer.",
        trustHeading: "Repository Trust Grant",
        trustDesc:
          "Blocks repository MCP servers, hooks, and SKILL.md scripts until you explicitly approve the current SHA-256 fingerprint.",
        noProjectHint: "Register or select a repository to manage its trust grant.",
        trustArtifactsLabel: "Sensitive artifacts detected",
        grantTrustBtn: "Trust Repository",
        revokeTrustBtn: "Revoke Trust",
        trustGrantedNotice: "Repository trust granted for current SHA-256 fingerprint.",
        trustRevokedNotice: "Repository trust revoked.",
        trustStates: {
          trusted: "Trusted",
          untrusted: "Untrusted",
          stale: "Modified (re-approval required)",
        },
        mcpHeading: "MCP Servers",
        mcpDesc: "Manage stdio/HTTP/SSE servers or import existing configurations.",
        importMcpBtn: "Import Claude / Cursor / VS Code",
        importedMcpPrefix: "Imported MCP servers:",
        mcpNameLabel: "MCP server name",
        mcpNamePlaceholder: "github-tools",
        mcpTransportLabel: "MCP transport",
        mcpTargetLabel: "MCP command or URL",
        mcpArgsLabel: "MCP arguments (optional)",
        mcpArgsPlaceholder: "-y @modelcontextprotocol/server-filesystem .",
        mcpEnvKeysLabel: "Env var names (keys only)",
        mcpEnvKeysPlaceholder: "GITHUB_TOKEN, API_KEY",
        addMcpBtn: "Add MCP",
        emptyMcp: "No MCP servers configured yet.",
        probeToolsBtn: "List Tools",
        removeBtn: "Remove",
        skillsHeading: "Portable Skills (SKILL.md)",
        skillsDesc: "Skills discovered in the current repository and ~/.gaolda/skills.",
        emptySkills: "No SKILL.md files discovered.",
        vsixHeading: "Offline .vsix Extensions",
        vsixDesc:
          "Install local .vsix packages offline with ZIP integrity, manifest validation, and traversal protection.",
        vsixPathLabel: ".vsix file path",
        browseVsixBtn: "Browse .vsix",
        installVsixBtn: "Install .vsix",
        vsixInstalledPrefix: "Extension installed:",
        emptyVsix: "No offline .vsix extensions installed.",
      },
      cursor: {
        dialogLabel: "Inline Edit & Composer",
        inlineTab: "Inline Edit (⌘⌥K)",
        composerTab: "Composer @context (⌘⌥I)",
        closeBtn: "Close",
        noActiveProject: "Open or register a repository first to edit files.",
        filePathLabel: "Relative file path",
        startLineLabel: "Start line",
        endLineLabel: "End line",
        instructionLabel: "Edit instruction",
        instructionPlaceholder: "Refactor this function to validate input…",
        generateBtn: "Generate Diff",
        applyAcceptedBtn: "Apply Accepted Hunks",
        rejectAllBtn: "Discard",
        appliedHunksPrefix: "Applied hunks:",
        composerPromptLabel: "Composer prompt with @context",
        composerPromptPlaceholder: "Use @file:path @symbol:name @git to plan edits…",
        runComposerBtn: "Generate Plan",
        contextResolvedPrefix: "Resolved context:",
        applyFileBtn: "Apply File",
        appliedBadge: "Applied",
        appliedFilePrefix: "Updated file:",
      },
      terminalDeck: {
        noProjectHint: "Open or register a folder to launch parallel terminals and CLIs.",
        newShellBtn: "Terminal",
        notInstalledHint: "Not installed on PATH",
        isolateBranchToggle: "Isolated branch (Worktree)",
        layoutLabel: "Terminal pane layout",
        sharedBusBtn: "Shared Bus",
        offlineNote: "Offline Mode active: cloud API keys scrubbed from terminal environments.",
        emptyState:
          "Launch an interactive shell or any detected CLI (OpenCode, Claude, Codex, Gemini, Pi, AGY) in 1 click.",
        cleanDiff: "No pending changes in this worktree.",
        diffBtn: "Diff",
        mergeBtn: "Merge",
        resumeBtn: "Resume",
        stopBtn: "Stop",
        closePaneBtn: "Close pane",
        sendInputPlaceholder: "Send input to this terminal…",
        emptyBus: "No coordination messages in .gaolda/bus/messages.jsonl yet.",
        busInputPlaceholder: "Publish coordination note to shared bus…",
        busSendBtn: "Publish",
      },
    },
    onboarding: {
      dialogLabel: "Gaolda IDE Welcome Setup",
      skipAll: "Skip setup",
      backBtn: "Back",
      nextBtn: "Continue",
      steps: {
        welcome: "Welcome",
        import: "Import",
        hardware: "System",
        ready: "Ready",
      },
      welcomeTitle: "Welcome to Gaolda IDE",
      welcomeSubtitle:
        "Local-first agentic development environment with zero telemetry. Configure your workspace in seconds.",
      languageLabel: "Language",
      themeLabel: "Color Theme",
      darkTheme: "Gaolda Dark",
      lightTheme: "Gaolda Light",
      startupModeLabel: "Default Startup Surface",
      startupIde: "IDE + Agents",
      startupIdeOnly: "IDE Only",
      startupAgents: "Agents",
      startupRemember: "Remember last",
      zeroConfigTitle: "No Ollama or API key yet? Get started in 1 click",
      zeroConfigSubtitle:
        "No need to install Ollama or run terminal commands. Choose how you want to start today:",
      zeroConfigRecommendedBadge: "Recommended for your RAM",
      zeroConfigInstallBtn: "Install Recommended Local AI",
      zeroConfigInstallingRuntime: "Step 1/3 · Installing verified llama-server engine…",
      zeroConfigDownloadingModel: "Step 2/3 · Downloading GGUF model…",
      zeroConfigLoadingModel: "Step 3/3 · Loading model into memory…",
      zeroConfigReadyNotice: "All set! Your local model is installed and running on 127.0.0.1.",
      zeroConfigCancelBtn: "Cancel download",
      zeroConfigCloudBtn: "Paste Cloud API Key",
      zeroConfigEditorOnlyBtn: "Continue as Editor Only",
      zeroConfigOfflineHint:
        "Offline Mode active: continue as Editor Only or import a .gguf from USB in Models.",
      importTitle: "Import from your current editor",
      importSubtitle:
        "Bring your editor settings, keybindings, compatible extensions, MCP servers (secret-free), and skills from Antigravity, VS Code, Cursor, or Windsurf.",
      scanningEditors: "Scanning installed editors on this machine…",
      noEditorsDetected:
        "No existing editor configurations were detected. You are ready for a clean start.",
      detectedBadge: "Detected",
      notInstalledBadge: "Not found",
      optionSettings: "Editor settings (font, tabSize, autoSave, wordWrap)",
      optionKeybindings: "Keyboard shortcuts (keybindings)",
      optionExtensions: "Compatible extensions (skips proprietary extensions)",
      optionMcp: "MCP servers (strips raw secrets, keeps env var names only)",
      optionSkills: "Portable skills (SKILL.md)",
      importSelectedBtn: "Import Selected",
      importAndContinueBtn: "Import & Continue",
      skipImportBtn: "Skip Import",
      importingBtn: "Importing…",
      importSuccessPrefix: "Import complete:",
      hardwareTitle: "Hardware, Privacy & Detected Engines",
      hardwareSubtitle:
        "Gaolda adapts its RAM profile to your hardware and detects local model providers and CLIs.",
      offlineTitle: "Strict Offline Mode",
      offlineDesc: "Blocks remote downloads and cloud endpoints. Zero telemetry always enforced.",
      detectedEnginesHeading: "Ready local providers & CLIs",
      noEnginesDetected:
        "No local providers or CLIs found in PATH yet (you can configure them anytime in Models).",
      readyTitle: "You're all set!",
      readySubtitle:
        "Your workspace is configured. Open your first folder or jump straight into Gaolda IDE.",
      openFirstFolderBtn: "+ Open Folder & Start",
      enterWorkbenchBtn: "Enter Gaolda IDE",
      relaunchHeading: "Welcome Setup & Editor Migration",
      relaunchDesc:
        "Re-open the setup wizard anytime to import settings, extensions, MCP servers, or skills from Antigravity, VS Code, Cursor, or Windsurf.",
      relaunchBtn: "Open Setup Wizard / Import Config",
    },
    m4: {
      specGraph: {
        heading: "Dual Spec Graph (Navigator + Executable DAG)",
        desc: "Single source of truth in .gaolda/specs/*.md with bidirectional Markdown sync, cycle detection, and profile-capped dispatch.",
        noProjectHint: "Open or register a repository to view and run its Spec Graph.",
        navigatorModeBtn: "Navigator",
        dagModeBtn: "Executable DAG",
        dispatchReadyBtn: "Dispatch Ready",
        workersLabel: "Workers",
        nodesLabel: "nodes",
        edgesLabel: "edges",
        cycleDetectedPrefix: "Dependency cycle detected (dispatch blocked):",
        nodeIdLabel: "Spec ID",
        nodeIdPlaceholder: "spec-api",
        nodeTitleLabel: "Spec title",
        nodeTitlePlaceholder: "Implement API layer",
        dependsOnLabel: "Depends on (comma-separated IDs)",
        dependsOnPlaceholder: "spec-schema",
        createNodeBtn: "+ Create Spec",
        createdPrefix: "Spec created:",
        dispatchedPrefix: "Dispatched nodes:",
        nothingToDispatch: "No unblocked pending/ready nodes to dispatch.",
        emptySpecs: "No .gaolda/specs/*.md files yet.",
        statusLabel: "Status for",
        dependsPrefix: "Depends on",
        unblockedBadge: "Unblocked",
        blockedBadge: "Blocked",
        cycleBadge: "Cycle",
      },
      browser: {
        heading: "Browser Preview On-Demand (CDP)",
        desc: "Connects to system Chrome, Edge, Brave, or Chromium (0 MiB at rest, zero bundled browser bloat).",
        stoppedBadge: "Stopped · 0 MiB",
        offlineLoopbackNote: "Localhost only (Offline)",
        detectedBrowsersLabel: "Detected browsers",
        noBrowsersFound: "No Chrome, Edge, Brave, or Chromium detected.",
        localPortsLabel: "Detected local ports",
        noLocalPorts: "No local dev servers listening yet.",
        scanPortsBtn: "Scan Ports",
        urlInputLabel: "Preview URL",
        launchBtn: "Launch Preview",
        navigateBtn: "Navigate",
        screenshotBtn: "Screenshot",
        domBtn: "DOM",
        stopBtn: "Stop",
        consoleTab: "Console",
        networkTab: "Network",
        domTab: "DOM",
        emptyConsole: "No console output captured yet.",
        emptyNetwork: "No network requests captured yet.",
        emptyDom: "Click DOM while running to inspect the active page.",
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
