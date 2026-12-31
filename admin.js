(() => {
  'use strict';

  const CATEGORIES = [
    'Graphic Design',
    'Website Design',
    'Motion Graphics',
    'Animation',
    'AI Video Creation',
  ];
  const SIZES = ['', 'w', 't', 'sq'];
  const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  const BUCKET = 'project-images';

  const config = window.SUPABASE_CONFIG || {};
  const loginView = document.querySelector('#login-view');
  const dashboardView = document.querySelector('#dashboard-view');
  const loginForm = document.querySelector('#login-form');
  const loginStatus = document.querySelector('#login-status');
  const projectList = document.querySelector('#project-list');
  const loadingState = document.querySelector('#loading-state');
  const emptyState = document.querySelector('#empty-state');
  const globalStatus = document.querySelector('#global-status');
  const projectDialog = document.querySelector('#project-dialog');
  const projectForm = document.querySelector('#project-form');
  const formStatus = document.querySelector('#form-status');
  const saveButton = document.querySelector('#save-project');
  const imageInput = document.querySelector('#image-file');
  const imageDropArea = document.querySelector('#image-drop-area');
  const imagePreview = document.querySelector('#image-preview');
  const optimizationStatus = document.querySelector('#optimization-status');
  const deleteDialog = document.querySelector('#delete-dialog');
  const deleteMessage = document.querySelector('#delete-message');

  let supabase;
  let projects = [];
  let editingProject = null;
  let pendingDelete = null;
  let galleryItems = [];
  let gallerySelectionVersion = 0;
  let imageSelectionTasks = Promise.resolve();
  let activeImageSelections = 0;
  let savingProject = false;

  const OPTIMIZED_MAX_DIMENSION = 2000;
  const OPTIMIZED_QUALITY = 0.9;

  function formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function setOptimizationStatus(message = '', show = false) {
    optimizationStatus.textContent = message;
    optimizationStatus.hidden = !show;
  }

  function setStatus(element, message, type = '') {
    element.textContent = message;
    element.className = `status${type ? ` ${type}` : ''}`;
  }

  function isConfigured() {
    return (
      config.url &&
      !config.url.includes('YOUR_SUPABASE') &&
      config.publishableKey &&
      !config.publishableKey.includes('YOUR_SUPABASE')
    );
  }

  function initializeClient() {
    if (!window.supabase?.createClient) {
      setStatus(loginStatus, 'Supabase SDK could not be loaded.', 'error');
      loginView.hidden = false;
      return false;
    }

    if (!isConfigured()) {
      setStatus(
        loginStatus,
        'Supabase configuration is missing. Add the project URL and publishable key.',
        'error',
      );
      loginView.hidden = false;
      return false;
    }

    supabase = window.supabase.createClient(config.url, config.publishableKey);
    return true;
  }

  function isAdmin(user) {
    return user?.app_metadata?.role === 'admin';
  }

  function showLogin(message = '') {
    dashboardView.hidden = true;
    loginView.hidden = false;
    setStatus(loginStatus, message, message ? 'error' : '');
  }

  function showDashboard(user) {
    loginView.hidden = true;
    dashboardView.hidden = false;
    document.querySelector('#admin-user').textContent = user.email || '';
  }

  function resetPreview() {
    gallerySelectionVersion += 1;
    galleryItems.forEach((item) => {
      if (item.localPreviewUrl) URL.revokeObjectURL(item.localPreviewUrl);
    });
    galleryItems = [];
    imageInput.value = '';
    projectForm.elements.image_path.value = '';
    projectForm.elements.image_alt.value = '';
    renderImagePreviews();
    setOptimizationStatus();
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size === 0) {
            reject(new Error('Image optimization produced an empty file.'));
            return;
          }
          resolve(blob);
        },
        type,
        quality,
      );
    });
  }

  function loadImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('The selected image could not be read.'));
      image.src = source;
    });
  }

  async function optimizeImage(file) {
    if (file.type === 'image/gif') {
      return {
        file,
        type: file.type,
        extension: 'gif',
        optimized: false,
      };
    }

    const sourceUrl = URL.createObjectURL(file);
    try {
      const image = await loadImage(sourceUrl);
      const scale = Math.min(
        1,
        OPTIMIZED_MAX_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight),
      );
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser cannot optimize images.');

      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, width, height);

      let blob = await canvasToBlob(
        canvas,
        'image/webp',
        OPTIMIZED_QUALITY,
      );
      if (blob.type !== 'image/webp' || blob.size === 0) {
        throw new Error('WebP optimization is not supported.');
      }

      if (blob.size >= file.size) {
        return {
          file,
          type: file.type,
          extension: file.name.split('.').pop()?.toLowerCase() || 'jpg',
          optimized: false,
          keptOriginal: true,
        };
      }

      return {
        file: new File([blob], file.name, { type: 'image/webp' }),
        type: 'image/webp',
        extension: 'webp',
        optimized: true,
      };
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  }

  function imageFingerprint(file) {
    return [
      file.name.toLowerCase(),
      file.size,
      file.lastModified,
      file.type,
    ].join(':');
  }

  function syncGalleryCoverFields() {
    const cover = galleryItems[0];
    projectForm.elements.image_path.value = cover?.image_path || '';
    projectForm.elements.image_alt.value = cover?.image_alt || '';
  }

  function preserveGalleryCoverAlt() {
    if (galleryItems.length) {
      galleryItems[0].image_alt =
        projectForm.elements.image_alt.value.trim() || null;
    }
  }

  function renderImagePreviews() {
    imagePreview.replaceChildren();
    if (!galleryItems.length) {
      imagePreview.append(createElement('span', '', 'No images selected'));
      return;
    }

    galleryItems.forEach((item, index) => {
      const card = createElement('article', 'gallery-image-item');
      const image = createElement('img', 'gallery-image-preview');
      image.alt =
        item.image_alt ||
        `${projectForm.elements.title.value.trim() || 'Project'} image ${index + 1}`;
      image.src = item.localPreviewUrl || getImageUrl(item.image_path);
      image.addEventListener(
        'error',
        () => {
          image.alt = 'Image preview unavailable';
        },
        { once: true },
      );

      const meta = createElement('div', 'gallery-image-meta');
      meta.append(
        createElement('span', '', `Image ${index + 1}`),
        ...(index === 0
          ? [createElement('span', 'gallery-image-cover', 'Cover')]
          : []),
      );

      const controls = createElement('div', 'gallery-image-controls');
      const moveUp = createButton('Move up', 'secondary', () =>
        moveGalleryImage(index, -1),
      );
      const moveDown = createButton('Move down', 'secondary', () =>
        moveGalleryImage(index, 1),
      );
      moveUp.setAttribute('aria-label', `Move image ${index + 1} up`);
      moveDown.setAttribute('aria-label', `Move image ${index + 1} down`);
      moveUp.disabled = index === 0;
      moveDown.disabled = index === galleryItems.length - 1;
      const remove = createButton('Remove', 'danger', () =>
        removeGalleryImage(index),
      );
      remove.setAttribute('aria-label', `Remove image ${index + 1}`);
      controls.append(
        moveUp,
        moveDown,
        remove,
      );
      card.append(image, meta, controls);
      imagePreview.append(card);
    });
  }

  function moveGalleryImage(index, offset) {
    preserveGalleryCoverAlt();
    const target = index + offset;
    if (target < 0 || target >= galleryItems.length) return;
    [galleryItems[index], galleryItems[target]] = [
      galleryItems[target],
      galleryItems[index],
    ];
    syncGalleryCoverFields();
    renderImagePreviews();
  }

  function removeGalleryImage(index) {
    preserveGalleryCoverAlt();
    const [removed] = galleryItems.splice(index, 1);
    if (removed?.localPreviewUrl) URL.revokeObjectURL(removed.localPreviewUrl);
    syncGalleryCoverFields();
    renderImagePreviews();
  }

  async function selectImages(files, version) {
    if (version !== gallerySelectionVersion) return;
    if (!files.length) {
      imageInput.value = '';
      return;
    }

    const coverAltBeforeSelection =
      projectForm.elements.image_alt.value.trim();
    const hadGalleryItems = galleryItems.length > 0;
    preserveGalleryCoverAlt();
    const errors = [];
    let added = 0;
    let duplicates = 0;
    const fingerprints = new Set(
      galleryItems.map((item) => item.fingerprint).filter(Boolean),
    );
    imageInput.value = '';
    setOptimizationStatus(`Preparing ${files.length} image(s)…`, true);

    for (const file of files) {
      if (!ALLOWED_TYPES.includes(file.type)) {
        errors.push(`${file.name}: choose a JPEG, PNG, WebP or GIF image.`);
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        errors.push(`${file.name}: the image exceeds 10 MB.`);
        continue;
      }

      const fingerprint = imageFingerprint(file);
      if (fingerprints.has(fingerprint)) {
        duplicates += 1;
        continue;
      }
      fingerprints.add(fingerprint);

      let optimized;
      try {
        optimized = await optimizeImage(file);
      } catch {
        optimized = { file, optimized: false, type: file.type };
        errors.push(`${file.name}: optimization failed; the original will be used.`);
      }

      if (version !== gallerySelectionVersion) return;
      if (!optimized.file || optimized.file.size === 0) {
        errors.push(`${file.name}: image optimization produced an empty file.`);
        continue;
      }
      if (optimized.file.size > MAX_IMAGE_BYTES) {
        errors.push(`${file.name}: the optimized image exceeds 10 MB.`);
        continue;
      }

      const duplicateAddedDuringOptimization = galleryItems.some(
        (item) => item.fingerprint === fingerprint,
      );
      if (duplicateAddedDuringOptimization) {
        duplicates += 1;
        continue;
      }

      galleryItems.push({
        file: optimized.file,
        fingerprint,
        image_path: '',
        image_alt: null,
        localPreviewUrl: URL.createObjectURL(optimized.file),
        uploadedPath: '',
      });
      added += 1;
    }

    if (added && !hadGalleryItems && coverAltBeforeSelection) {
      galleryItems[0].image_alt = coverAltBeforeSelection;
    }
    if (galleryItems.length) {
      syncGalleryCoverFields();
    } else {
      projectForm.elements.image_path.value = '';
    }
    renderImagePreviews();
    setOptimizationStatus(
      `${added} image(s) added · ${galleryItems.length} in gallery${duplicates ? ` · skipped ${duplicates} duplicate(s)` : ''}`,
      true,
    );
    setStatus(formStatus, errors.join(' '), errors.length ? 'error' : '');
  }

  function queueImageSelection(files) {
    if (!files.length) {
      imageInput.value = '';
      return;
    }
    imageInput.value = '';
    if (savingProject) {
      setStatus(formStatus, 'Wait for the project save to finish before adding images.', 'error');
      return;
    }

    const version = gallerySelectionVersion;
    activeImageSelections += 1;
    saveButton.disabled = true;
    imageSelectionTasks = imageSelectionTasks
      .catch((error) => {
        setStatus(formStatus, `Could not prepare images: ${error.message}`, 'error');
      })
      .then(() => selectImages(files, version))
      .catch((error) => {
        setStatus(formStatus, `Could not prepare images: ${error.message}`, 'error');
      })
      .finally(() => {
        activeImageSelections -= 1;
        saveButton.disabled = savingProject || activeImageSelections > 0;
      });
  }

  function getImageUrl(path) {
    if (!path) return '';
    const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
    return data?.publicUrl || '';
  }

  function validateUrl(value) {
    if (value == null || value === '') return true;
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        Boolean(url.hostname) &&
        /^https?:\/\/[^/?#\s]+/i.test(value)
      );
    } catch {
      return false;
    }
  }

  function validateProject(values) {
    if (!values.title.trim()) return 'Enter a project title.';
    if (values.title.length > 160) return 'Project title is too long.';
    if (!CATEGORIES.includes(values.category)) return 'Choose a valid category.';
    if (!values.description.trim()) return 'Enter a project description.';
    if (values.description.length > 2000) return 'Project description is too long.';
    if (values.project_url && !validateUrl(values.project_url))
      return 'Project URL must be a valid HTTP or HTTPS URL.';
    if (values.project_url && values.project_url.length > 2048)
      return 'Project URL is too long.';
    if (values.role.length > 120) return 'Role is too long.';
    if (values.creator_name.length > 160) return 'Creator name is too long.';
    if (values.image_alt.length > 240) return 'Image alt text is too long.';
    if (!SIZES.includes(values.size)) return 'Choose a valid card size.';
    if (
      values.display_order !== null &&
      (!Number.isInteger(values.display_order) ||
        values.display_order < 1 ||
        values.display_order > 999999)
    ) {
      return 'Display order must be a whole number from 1 to 999999.';
    }
    return '';
  }

  function projectFromForm() {
    const data = new FormData(projectForm);
    const projectUrl = String(data.get('project_url') || '').trim();
    const displayOrderValue = String(data.get('display_order') || '').trim();
    return {
      title: String(data.get('title') || '').trim(),
      category: String(data.get('category') || ''),
      description: String(data.get('description') || '').trim(),
      image_path: String(data.get('image_path') || '').trim(),
      image_alt: String(data.get('image_alt') || '').trim(),
      project_url: projectUrl || null,
      role: String(data.get('role') || '').trim(),
      creator_name: String(data.get('creator_name') || '').trim(),
      size: String(data.get('size') || ''),
      display_order: displayOrderValue ? Number(displayOrderValue) : null,
      published: data.get('published') === 'on',
    };
  }

  function setFormValues(project) {
    projectForm.elements.title.value = project.title || '';
    projectForm.elements.category.value = project.category || '';
    projectForm.elements.description.value = project.description || '';
    projectForm.elements.image_path.value = project.image_path || '';
    projectForm.elements.image_alt.value = project.image_alt || '';
    projectForm.elements.project_url.value = project.project_url || '';
    projectForm.elements.role.value = project.role || '';
    projectForm.elements.creator_name.value = project.creator_name || '';
    projectForm.elements.size.value = project.size || '';
    projectForm.elements.display_order.value = project.display_order ?? '';
    projectForm.elements.published.checked = Boolean(project.published);
  }

  function openProjectDialog(project = null) {
    editingProject = project;
    projectForm.reset();
    resetPreview();
    setFormValues(project || {});
    const savedGallery = Array.isArray(project?.gallery_images)
      ? [...project.gallery_images].sort(
          (left, right) => left.display_order - right.display_order,
        )
      : [];
    galleryItems = savedGallery.map((image) => ({
      image_path: image.image_path,
      image_alt:
        image.image_alt ||
        (image.image_path === project?.image_path
          ? project.image_alt || null
          : null),
      localPreviewUrl: '',
      file: null,
      fingerprint: '',
      uploadedPath: '',
    }));
    if (
      project?.image_path &&
      !galleryItems.some((image) => image.image_path === project.image_path)
    ) {
      galleryItems.unshift({
        image_path: project.image_path,
        image_alt: project.image_alt || null,
        localPreviewUrl: '',
        file: null,
        fingerprint: '',
        uploadedPath: '',
      });
    }
    syncGalleryCoverFields();
    renderImagePreviews();
    document.querySelector('#form-title').textContent = project
      ? 'Edit project'
      : 'Add project';
    setStatus(formStatus, '');
    projectDialog.showModal();
  }

  function closeProjectDialog() {
    if (savingProject) return;
    projectDialog.close();
    editingProject = null;
    resetPreview();
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function createButton(text, className, handler) {
    const button = createElement('button', `btn ${className}`, text);
    button.type = 'button';
    button.addEventListener('click', handler);
    return button;
  }

  function renderProjects() {
    const query = document.querySelector('#project-search').value.trim().toLowerCase();
    const visible = projects.filter((project) =>
      `${project.title} ${project.category}`.toLowerCase().includes(query),
    );

    projectList.replaceChildren();
    emptyState.hidden = visible.length > 0;
    loadingState.hidden = true;

    visible.forEach((project) => {
      const card = createElement('article', 'project-card');
      const cover = project.gallery_images?.[0];
      const image = getImageUrl(cover?.image_path || project.image_path);
      let thumbnail;
      if (image) {
        thumbnail = createElement('img', 'project-thumbnail');
        thumbnail.src = image;
        thumbnail.alt =
          cover?.image_alt || project.image_alt || project.title || '';
      } else {
        thumbnail = createElement('div', 'project-thumbnail empty', 'No image');
      }

      const details = createElement('div');
      details.append(
        createElement('h3', '', project.title || 'Untitled project'),
        createElement('div', 'project-card-meta', ''),
      );
      const meta = details.lastElementChild;
      meta.append(
        createElement('span', '', project.category || 'Uncategorized'),
        createElement(
          'span',
          `badge${project.published ? ' published' : ''}`,
          project.published ? 'Published' : 'Draft',
        ),
      );

      const actions = createElement('div', 'project-card-actions');
      actions.append(
        createButton('Edit', 'secondary', () => openProjectDialog(project)),
        createButton(
          project.published ? 'Unpublish' : 'Publish',
          'secondary',
          () => togglePublished(project),
        ),
        createButton('Delete', 'danger', () => openDeleteDialog(project)),
      );

      card.append(thumbnail, details, actions);
      projectList.append(card);
    });

    document.querySelector('#total-count').textContent = String(projects.length);
    document.querySelector('#published-count').textContent = String(
      projects.filter((project) => project.published).length,
    );
    document.querySelector('#draft-count').textContent = String(
      projects.filter((project) => !project.published).length,
    );
  }

  async function loadProjects() {
    loadingState.hidden = false;
    emptyState.hidden = true;
    projectList.replaceChildren();
    setStatus(globalStatus, '');

    const { data, error } = await supabase
      .from('projects')
      .select('*')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: true });

    loadingState.hidden = true;
    if (error) {
      setStatus(globalStatus, `Could not load projects: ${error.message}`, 'error');
      emptyState.hidden = false;
      emptyState.textContent = 'Projects could not be loaded.';
      return false;
    }

    const loadedProjects = Array.isArray(data) ? data : [];
    let galleryRows = [];
    if (loadedProjects.length) {
      const galleryResult = await supabase
        .from('project_gallery_images')
        .select('project_id,image_path,image_alt,display_order')
        .in(
          'project_id',
          loadedProjects.map((project) => project.id),
        )
        .order('display_order', { ascending: true });

      if (galleryResult.error) {
        setStatus(
          globalStatus,
          `Could not load gallery images: ${galleryResult.error.message}`,
          'error',
        );
        emptyState.hidden = false;
        emptyState.textContent =
          'Project gallery images could not be loaded. Try again before editing projects.';
        return false;
      }
      galleryRows = galleryResult.data || [];
    }

    const galleriesByProject = new Map();
    galleryRows.forEach((image) => {
      const projectGallery = galleriesByProject.get(image.project_id) || [];
      projectGallery.push(image);
      galleriesByProject.set(image.project_id, projectGallery);
    });
    projects = loadedProjects.map((project) => ({
      ...project,
      gallery_images: galleriesByProject.get(project.id) || [],
    }));
    emptyState.textContent = 'No projects found.';
    renderProjects();
    return true;
  }

  function safeFileName(name) {
    const base = name
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    return base || 'project-image';
  }

  function makeImagePath(file) {
    const extension =
      file.type === 'image/webp'
        ? 'webp'
        : file.type === 'image/gif'
          ? 'gif'
          : file.type === 'image/png'
            ? 'png'
            : file.type === 'image/jpeg'
              ? 'jpg'
              : file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const token =
      window.crypto?.randomUUID?.() ||
      `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const baseName = safeFileName(file.name).replace(/\.[^.]+$/, '');
    return `projects/${token}-${baseName}.${extension}`;
  }

  async function uploadPendingImages(uploadedPaths) {
    for (const item of galleryItems) {
      if (!item.file || item.uploadedPath) continue;
      if (!ALLOWED_TYPES.includes(item.file.type)) {
        throw new Error('Choose JPEG, PNG, WebP or GIF images.');
      }
      if (item.file.size > MAX_IMAGE_BYTES) {
        throw new Error('An image exceeds the 10 MB size limit.');
      }

      const path = makeImagePath(item.file);
      const { error } = await supabase.storage.from(BUCKET).upload(
        path,
        item.file,
        {
          contentType: item.file.type,
          upsert: false,
        },
      );
      if (error) throw error;

      item.image_path = path;
      item.uploadedPath = path;
      uploadedPaths.push(path);
    }
  }

  function projectImagePaths(project) {
    return [
      ...new Set(
        [
          project?.image_path,
          ...(project?.gallery_images || []).map((image) => image.image_path),
        ].filter(Boolean),
      ),
    ];
  }

  async function cleanupStoragePaths(paths) {
    const uniquePaths = [...new Set(paths.filter(Boolean))];
    if (!uniquePaths.length) {
      return { removedPaths: [], retainedPaths: [], failedPaths: [], error: '' };
    }

    try {
      const [projectRefs, galleryRefs] = await Promise.all([
        supabase
          .from('projects')
          .select('image_path')
          .in('image_path', uniquePaths),
        supabase
          .from('project_gallery_images')
          .select('image_path')
          .in('image_path', uniquePaths),
      ]);
      if (projectRefs.error) throw projectRefs.error;
      if (galleryRefs.error) throw galleryRefs.error;

      const referencedPaths = new Set([
        ...(projectRefs.data || []).map((project) => project.image_path),
        ...(galleryRefs.data || []).map((image) => image.image_path),
      ]);
      const retainedPaths = uniquePaths.filter((path) =>
        referencedPaths.has(path),
      );
      const removablePaths = uniquePaths.filter(
        (path) => !referencedPaths.has(path),
      );
      if (!removablePaths.length) {
        return {
          removedPaths: [],
          retainedPaths,
          failedPaths: [],
          error: '',
        };
      }

      const { error } = await supabase.storage
        .from(BUCKET)
        .remove(removablePaths);
      if (error) throw error;
      return {
        removedPaths: removablePaths,
        retainedPaths,
        failedPaths: [],
        error: '',
      };
    } catch (error) {
      return {
        removedPaths: [],
        retainedPaths: [],
        failedPaths: uniquePaths,
        error: error.message || 'Storage cleanup failed.',
      };
    }
  }

  async function rollbackSavedProject(projectId, previousProject) {
    if (!previousProject) {
      const { error } = await supabase.rpc('admin_delete_project', {
        p_id: projectId,
      });
      if (error) throw error;
      return;
    }

    const { error } = await supabase.rpc('admin_update_project', {
      p_id: projectId,
      p_title: previousProject.title,
      p_category: previousProject.category,
      p_description: previousProject.description,
      p_image_path: previousProject.image_path || null,
      p_image_alt: previousProject.image_alt || null,
      p_project_url: previousProject.project_url || null,
      p_role: previousProject.role || null,
      p_creator_name: previousProject.creator_name || null,
      p_size: previousProject.size || null,
      p_display_order: previousProject.display_order,
      p_published: Boolean(previousProject.published),
    });
    if (error) throw error;
  }

  function cleanupSummary(result) {
    const messages = [];
    if (result.failedPaths.length) {
      messages.push(
        `Could not clean up ${result.failedPaths.length} Storage object(s): ${result.error}`,
      );
    }
    if (result.retainedPaths.length) {
      messages.push(
        `Retained ${result.retainedPaths.length} object(s) still referenced by a project.`,
      );
    }
    return messages.join(' ');
  }

  async function saveProject(event) {
    event.preventDefault();
    if (savingProject) return;
    if (activeImageSelections) {
      setStatus(formStatus, 'Wait for image preparation to finish before saving.', 'error');
      return;
    }
    setStatus(formStatus, '');
    const values = projectFromForm();
    const validationError = validateProject(values);
    if (validationError) {
      setStatus(formStatus, validationError, 'error');
      return;
    }

    const closeButton = document.querySelector('#close-project-dialog');
    const cancelButton = document.querySelector('#cancel-project');
    savingProject = true;
    saveButton.disabled = true;
    closeButton.disabled = true;
    cancelButton.disabled = true;
    saveButton.textContent = 'Saving…';

    const previousProject = editingProject;
    const previousPaths = projectImagePaths(previousProject);
    const uploadedPaths = [];
    let projectId = previousProject?.id || '';
    let parentSaved = false;
    let gallerySaved = false;

    try {
      preserveGalleryCoverAlt();
      await uploadPendingImages(uploadedPaths);
      syncGalleryCoverFields();
      values.image_path = galleryItems[0]?.image_path || '';
      values.image_alt = galleryItems[0]?.image_alt || '';

      let result;
      if (previousProject) {
        result = await supabase.rpc('admin_update_project', {
          p_id: previousProject.id,
          p_title: values.title,
          p_category: values.category,
          p_description: values.description,
          p_image_path: values.image_path || null,
          p_image_alt: values.image_alt || null,
          p_project_url: values.project_url,
          p_role: values.role || null,
          p_creator_name: values.creator_name || null,
          p_size: values.size || null,
          p_display_order: values.display_order,
          p_published: values.published,
        });
      } else {
        result = await supabase.rpc('admin_create_project', {
          p_title: values.title,
          p_category: values.category,
          p_description: values.description,
          p_image_path: values.image_path || null,
          p_image_alt: values.image_alt || null,
          p_project_url: values.project_url,
          p_role: values.role || null,
          p_creator_name: values.creator_name || null,
          p_size: values.size || null,
          p_display_order: values.display_order,
          p_published: values.published,
        });
      }

      if (result.error) throw result.error;
      parentSaved = true;
      if (!projectId) {
        const createdProject = Array.isArray(result.data)
          ? result.data[0]
          : result.data;
        projectId = createdProject?.id || '';
      }
      if (!projectId) {
        throw new Error('The saved project ID could not be confirmed.');
      }

      const { error: galleryError } = await supabase.rpc(
        'admin_replace_project_gallery_images',
        {
          p_project_id: projectId,
          p_images: galleryItems.map((image) => ({
            image_path: image.image_path,
            image_alt: image.image_alt || null,
          })),
        },
      );
      if (galleryError) throw galleryError;
      gallerySaved = true;
    } catch (error) {
      let rollbackMessage = '';
      if (parentSaved && !gallerySaved && projectId) {
        try {
          await rollbackSavedProject(projectId, previousProject);
          parentSaved = false;
        } catch (rollbackError) {
          rollbackMessage = ` Parent rollback failed: ${rollbackError.message}. Newly uploaded images were retained.`;
        }
      }

      let cleanupResult = {
        removedPaths: [],
        retainedPaths: [],
        failedPaths: [],
        error: '',
      };
      if (uploadedPaths.length && !parentSaved) {
        cleanupResult = await cleanupStoragePaths(uploadedPaths);
        const removed = new Set(cleanupResult.removedPaths);
        galleryItems.forEach((image) => {
          if (removed.has(image.uploadedPath)) {
            image.uploadedPath = '';
            image.image_path = '';
          }
        });
        syncGalleryCoverFields();
        renderImagePreviews();
      }

      const cleanupMessage = cleanupSummary(cleanupResult);
      const retainedMessage =
        cleanupResult.retainedPaths.length && !cleanupMessage
          ? ' Newly uploaded images were retained because project records still reference them.'
          : '';
      setStatus(
        formStatus,
        `Could not save the project: ${error.message || 'Unexpected error.'}${rollbackMessage}${cleanupMessage ? ` ${cleanupMessage}` : ''}${retainedMessage}`,
        'error',
      );
      return;
    } finally {
      savingProject = false;
      saveButton.disabled = activeImageSelections > 0;
      closeButton.disabled = false;
      cancelButton.disabled = false;
      saveButton.textContent = 'Save project';
    }

    const newPaths = new Set(galleryItems.map((image) => image.image_path).filter(Boolean));
    const obsoletePaths = previousPaths.filter((path) => !newPaths.has(path));
    closeProjectDialog();
    const cleanupResult = await cleanupStoragePaths(obsoletePaths);
    const cleanupMessage = cleanupSummary(cleanupResult);
    const projectsLoaded = await loadProjects();
    if (!projectsLoaded) {
      if (cleanupMessage) {
        setStatus(
          globalStatus,
          `${globalStatus.textContent} ${cleanupMessage}`,
          'error',
        );
      }
      return;
    }
    setStatus(
      globalStatus,
      cleanupMessage ? `Project saved. ${cleanupMessage}` : 'Project saved.',
      cleanupResult.failedPaths.length ? 'error' : 'success',
    );
  }

  async function togglePublished(project) {
    setStatus(globalStatus, '');
    const { error } = await supabase
      .from('projects')
      .update({ published: !project.published })
      .eq('id', project.id);

    if (error) {
      setStatus(globalStatus, `Could not update publication: ${error.message}`, 'error');
      return;
    }
    await loadProjects();
  }

  function openDeleteDialog(project) {
    pendingDelete = project;
    deleteMessage.textContent =
      `Delete “${project.title || 'Untitled project'}”? This cannot be undone.`;
    deleteDialog.showModal();
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const project = pendingDelete;
    const paths = projectImagePaths(project);
    const button = document.querySelector('#confirm-delete');
    button.disabled = true;
    setStatus(globalStatus, '');

    try {
      const { error } = await supabase.rpc('admin_delete_project', {
        p_id: project.id,
      });
      if (error) throw error;

      deleteDialog.close();
      pendingDelete = null;
      const cleanupResult = await cleanupStoragePaths(paths);
      const cleanupMessage = cleanupSummary(cleanupResult);
      const projectsLoaded = await loadProjects();
      if (!projectsLoaded) {
        if (cleanupMessage) {
          setStatus(
            globalStatus,
            `${globalStatus.textContent} ${cleanupMessage}`,
            'error',
          );
        }
        return;
      }
      setStatus(
        globalStatus,
        cleanupMessage ? `Project deleted. ${cleanupMessage}` : 'Project deleted.',
        cleanupResult.failedPaths.length ? 'error' : 'success',
      );
    } catch (error) {
      setStatus(globalStatus, `Could not delete project: ${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) {
      showLogin(`Could not sign out: ${error.message}`);
      return;
    }
    showLogin();
  }

  async function handleSession(session) {
    if (!session?.user) {
      showLogin();
      return;
    }
    if (!isAdmin(session.user)) {
      await supabase.auth.signOut();
      showLogin('Your account does not have administrator access.');
      return;
    }
    showDashboard(session.user);
    await loadProjects();
  }


  document.querySelector('#sign-out').addEventListener('click', signOut);
  document.querySelector('#add-project').addEventListener('click', () =>
    openProjectDialog(),
  );
  document.querySelector('#project-search').addEventListener('input', renderProjects);
  document.querySelector('#close-project-dialog').addEventListener('click', closeProjectDialog);
  document.querySelector('#cancel-project').addEventListener('click', closeProjectDialog);
  document.querySelector('#cancel-delete').addEventListener('click', () => {
    pendingDelete = null;
    deleteDialog.close();
  });
  document.querySelector('#confirm-delete').addEventListener('click', confirmDelete);
  projectForm.addEventListener('submit', saveProject);
  imageInput.addEventListener('change', () => {
    queueImageSelection(Array.from(imageInput.files || []));
  });

  imageDropArea.addEventListener('click', () => imageInput.click());
  imageDropArea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      imageInput.click();
    }
  });

  ['dragenter', 'dragover'].forEach((eventName) => {
    imageDropArea.addEventListener(eventName, (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      imageDropArea.classList.add('drag-over');
    });
  });

  ['dragleave', 'dragend'].forEach((eventName) => {
    imageDropArea.addEventListener(eventName, (event) => {
      event.preventDefault();
      event.stopPropagation();
      imageDropArea.classList.remove('drag-over');
    });
  });

  imageDropArea.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    imageDropArea.classList.remove('drag-over');
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) {
      setStatus(formStatus, 'Drop one or more image files into the upload area.', 'error');
      return;
    }
    queueImageSelection(files);
  });

  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => event.preventDefault());

  projectDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeProjectDialog();
  });
  deleteDialog.addEventListener('cancel', () => {
    pendingDelete = null;
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setStatus(loginStatus, '');
    const submitButton = loginForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    submitButton.textContent = 'Signing in…';

    try {
      const email = document.querySelector('#login-email').value.trim();
      const password = document.querySelector('#login-password').value;
      if (!email || !password) {
        setStatus(loginStatus, 'Enter your email and password.', 'error');
        return;
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
      await handleSession(data.session);
    } catch (error) {
      showLogin(error.message || 'Could not sign in.');
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = 'Sign in';
    }
  });

  async function start() {
    loginView.hidden = false;
    if (!initializeClient()) return;

    const { data, error } = await supabase.auth.getSession();
    if (error) {
      showLogin(`Could not restore your session: ${error.message}`);
      return;
    }
    await handleSession(data.session);

    supabase.auth.onAuthStateChange(async (_event, session) => {
      await handleSession(session);
    });
  }

  start();
})();
