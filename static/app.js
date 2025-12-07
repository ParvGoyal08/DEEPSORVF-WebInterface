class VesselTracker {
    constructor() {
        this.bboxData = null;
        this.video = document.getElementById('video');
        this.canvas = document.getElementById('overlay');
        this.ctx = this.canvas.getContext('2d');
        this.visibility = {}; // Track visibility state for each vessel ID
        this.expanded = {}; // Track expanded state for each vessel ID (more/hide button)
        this.selectedVessel = null; // Currently selected vessel ID
        this.currentFrame = 0;
        this.originalSize = [1920, 1080];
        this.displaySize = [500, 281]; // Will be updated when video loads
        this.baseDisplaySize = [500, 281]; // Original display size from JSON
        this.shipLogo = null; // Ship logo image
        this.logoPositions = {}; // Track logo positions for click detection
        this.vesselMap = new Map(); // Map vessel IDs to vessel data
        this.showGrid = false; // Grid visibility toggle
        this.isUTC = true; // Time display mode
        this.tooltip = document.getElementById('vessel-tooltip');
        this.hoveredVessel = null;
        
        // Configurable parameters for info box positioning and sizing
        this.infoBoxParams = {
            width: 120,          // Width of the info box in pixels (increased for text)
            offsetFromBottom: 10, // Distance from bottom of vessel box to info box
            buttonWidth: 50,      // Width of more/hide button (increased)
            buttonHeight: 20,     // Height of more/hide button (increased)
            textPadding: 5,       // Padding around text (increased)
            lineHeight: 17,       // Height between text lines (increased for 13px font)
            verticalOffset: -40,  // Adjust info box position upward (negative = up, positive = down)
            horizontalSpacing: 10 // Minimum spacing between boxes to prevent overlap
        };
        
        this.init();
    }
    
    async init() {
        try {
            await this.loadBboxData();
            await this.loadShipLogo();
            this.setupEventListeners();
            this.initializeVisibility();
            this.buildVesselList();
            this.updateVideoInfo();
        } catch (error) {
            console.error('Initialization error:', error);
        }
    }
    
    async loadBboxData() {
        const response = await fetch('/result/video/bbox_data.json?v=' + Date.now());
        if (!response.ok) {
            throw new Error(`Failed to load bbox data: ${response.status}`);
        }
        this.bboxData = await response.json();
        this.originalSize = this.bboxData.original_size;
        // Store the original display size from JSON, but we'll update it based on actual video size
        this.baseDisplaySize = this.bboxData.display_size;
        
        // Wait for video to load metadata to get actual display size
        // Use multiple attempts with delays to handle race conditions
        if (this.video.readyState >= 1) {
            setTimeout(() => this.syncCanvasSize(), 100);
            setTimeout(() => this.syncCanvasSize(), 300);
        }
        
        // Canvas is always interactive for hover detection
        this.canvas.style.pointerEvents = 'auto';
        
        console.log(`Loaded ${this.bboxData.frames.length} frames`);
    }
    
    async loadShipLogo() {
        return new Promise((resolve, reject) => {
            this.shipLogo = new Image();
            this.shipLogo.onload = () => {
                console.log('Ship logo loaded successfully');
                resolve();
            };
            this.shipLogo.onerror = () => {
                console.error('Failed to load ship logo');
                reject(new Error('Failed to load ship logo'));
            };
            this.shipLogo.src = '/static/images/ship_logo.png';
        });
    }
    
    setupEventListeners() {
        // Video time update - sync with frame data
        this.video.addEventListener('timeupdate', () => {
            this.updateFrameFromTime();
            this.updateTimeline();
        });
        
        // Video play/pause events
        this.video.addEventListener('play', () => {
            this.canvas.style.pointerEvents = 'auto';
            this.updatePlayPauseIcon(true);
        });
        
        this.video.addEventListener('pause', () => {
            this.canvas.style.pointerEvents = 'auto'; // Keep enabled for hover and selection
            this.updatePlayPauseIcon(false);
        });
        
        // Ensure canvas is always interactive for hover detection
        this.canvas.style.pointerEvents = 'auto';
        
        this.video.addEventListener('loadedmetadata', () => {
            // Use multiple attempts to ensure proper sizing
            setTimeout(() => this.syncCanvasSize(), 50);
            setTimeout(() => this.syncCanvasSize(), 200);
            setTimeout(() => this.syncCanvasSize(), 500);
            this.updateTimeline();
        });
        
        this.video.addEventListener('loadeddata', () => {
            setTimeout(() => this.syncCanvasSize(), 50);
            this.updateTimeline();
        });
        
        this.video.addEventListener('resize', () => {
            this.syncCanvasSize();
        });
        
        // Handle window resize with proper debouncing
        let resizeTimeout;
        const handleResize = () => {
            clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(() => {
                // Use requestAnimationFrame to ensure layout is complete
                requestAnimationFrame(() => {
                    this.syncCanvasSize();
                });
            }, 150);
        };
        
        window.addEventListener('resize', handleResize);
        
        // Use ResizeObserver to watch for video container and video element size changes
        if (window.ResizeObserver) {
            const videoContainer = this.video.parentElement;
            const resizeObserver = new ResizeObserver(() => {
                // Debounce resize observer callbacks
                clearTimeout(resizeTimeout);
                resizeTimeout = setTimeout(() => {
                    requestAnimationFrame(() => {
                        this.syncCanvasSize();
                    });
                }, 50);
            });
            resizeObserver.observe(videoContainer);
            resizeObserver.observe(this.video);
        }
        
        // Canvas interactions
        this.canvas.addEventListener('click', (event) => {
            this.handleCanvasClick(event);
        });
        
        this.canvas.addEventListener('mousemove', (event) => {
            this.handleCanvasHover(event);
        });
        
        this.canvas.addEventListener('mouseleave', () => {
            this.hideTooltip();
        });
        
        // Playback controls
        document.getElementById('play-pause').addEventListener('click', () => {
            if (this.video.paused) {
                this.video.play();
            } else {
                this.video.pause();
            }
        });
        
        document.getElementById('step-back').addEventListener('click', () => {
            this.video.currentTime = Math.max(0, this.video.currentTime - 1);
        });
        
        document.getElementById('step-forward').addEventListener('click', () => {
            this.video.currentTime = Math.min(this.video.duration, this.video.currentTime + 1);
        });
        
        document.getElementById('playback-speed').addEventListener('change', (e) => {
            this.video.playbackRate = parseFloat(e.target.value);
        });
        
        // Timeline scrubber
        const timelineScrubber = document.getElementById('timeline-scrubber');
        timelineScrubber.addEventListener('input', (e) => {
            if (this.video.duration) {
                this.video.currentTime = (e.target.value / 100) * this.video.duration;
            }
        });
        
        // Toolbar buttons
        document.getElementById('toggle-grid').addEventListener('click', () => {
            this.showGrid = !this.showGrid;
            document.getElementById('toggle-grid').classList.toggle('active', this.showGrid);
            this.drawCurrentFrame();
        });
        
        // Panel controls
        document.getElementById('show-all-tracks').addEventListener('change', (e) => {
            if (e.target.checked) {
                this.showAllVessels();
            } else {
                this.hideAllVessels();
            }
        });
        
        document.getElementById('vessel-filter').addEventListener('change', () => {
            this.buildVesselList();
        });
        
        // Time toggle
        document.getElementById('time-toggle').addEventListener('click', () => {
            this.isUTC = !this.isUTC;
            document.getElementById('time-toggle').textContent = this.isUTC ? 'UTC' : 'LOCAL';
            this.updateTimeDisplay();
        });
    }
    
    syncCanvasSize() {
        // Wait for next frame to ensure layout is complete
        requestAnimationFrame(() => {
            this._syncCanvasSizeInternal();
        });
    }
    
    _syncCanvasSizeInternal() {
        // Get the video's actual displayed bounding rect
        // This accounts for object-fit: contain and any CSS transformations
        const videoRect = this.video.getBoundingClientRect();
        const containerRect = this.video.parentElement.getBoundingClientRect();
        
        if (videoRect.width <= 0 || videoRect.height <= 0) {
            // Not ready yet, try again later
            setTimeout(() => this.syncCanvasSize(), 100);
            return;
        }
        
        // The displayed size is the video's bounding rect
        const displayedWidth = videoRect.width;
        const displayedHeight = videoRect.height;
        
        // Calculate offset relative to container (video may be centered)
        const offsetX = videoRect.left - containerRect.left;
        const offsetY = videoRect.top - containerRect.top;
        
        // Only update if dimensions are valid
        if (displayedWidth > 0 && displayedHeight > 0) {
            // Check if size or position actually changed
            const sizeChanged = 
                Math.abs(this.displaySize[0] - displayedWidth) > 0.5 || 
                Math.abs(this.displaySize[1] - displayedHeight) > 0.5;
            
            // Store current canvas position to detect position changes
            const currentTop = parseFloat(this.canvas.style.top) || 0;
            const currentLeft = parseFloat(this.canvas.style.left) || 0;
            const positionChanged = 
                Math.abs(currentTop - offsetY) > 0.5 || 
                Math.abs(currentLeft - offsetX) > 0.5;
            
            this.displaySize = [displayedWidth, displayedHeight];
            
            // Set canvas internal resolution (must match CSS size exactly)
            this.canvas.width = displayedWidth;
            this.canvas.height = displayedHeight;
            
            // Set canvas CSS size to match video exactly
            this.canvas.style.width = displayedWidth + 'px';
            this.canvas.style.height = displayedHeight + 'px';
            
            // Position canvas to match video position within container
            this.canvas.style.position = 'absolute';
            this.canvas.style.top = offsetY + 'px';
            this.canvas.style.left = offsetX + 'px';
            this.canvas.style.pointerEvents = 'auto';
            
            // Redraw if size or position changed
            if ((sizeChanged || positionChanged) && this.bboxData) {
                this.drawCurrentFrame();
            }
        }
    }
    
    updateFrameFromTime() {
        if (!this.bboxData) return;
        
        const currentTime = this.video.currentTime;
        const fps = this.bboxData.fps;
        const frameNumber = Math.floor(currentTime * fps);
        
        if (frameNumber !== this.currentFrame && frameNumber < this.bboxData.frames.length) {
            this.currentFrame = frameNumber;
            this.drawCurrentFrame();
            this.updateFrameInfo();
        }
    }
    
    updateFrameInfo() {
        this.updateTimeDisplay();
        this.buildVesselList();
    }
    
    formatTime(seconds) {
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);
        if (hours > 0) {
            return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        }
        return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    
    updateTimeDisplay() {
        if (!this.video.duration) return;
        
        const currentTime = this.formatTime(this.video.currentTime);
        const totalTime = this.formatTime(this.video.duration);
        
        document.getElementById('current-time').textContent = currentTime;
        document.getElementById('total-time').textContent = totalTime;
        
        const timePrefix = this.isUTC ? 'UTC' : 'LOCAL';
        const timeStr = `${timePrefix} ${currentTime}`;
        document.getElementById('time-display').textContent = timeStr;
    }
    
    updateTimeline() {
        if (!this.video.duration) return;
        const scrubber = document.getElementById('timeline-scrubber');
        scrubber.value = (this.video.currentTime / this.video.duration) * 100;
    }
    
    updatePlayPauseIcon(isPlaying) {
        const playIcon = document.getElementById('play-icon');
        const pauseIcon = document.getElementById('pause-icon');
        if (isPlaying) {
            playIcon.style.display = 'none';
            pauseIcon.style.display = 'block';
        } else {
            playIcon.style.display = 'block';
            pauseIcon.style.display = 'none';
        }
    }
    
    updateVideoInfo() {
        // Update coordinates and camera name from frame data if available
        if (this.bboxData && this.bboxData.frames.length > 0) {
            const frame = this.bboxData.frames[this.currentFrame];
            if (frame && frame.boxes.length > 0) {
                const firstBox = frame.boxes[0];
                if (firstBox.has_ais && firstBox.ais_data) {
                    const coords = `${firstBox.ais_data.lat.toFixed(5)} N, ${firstBox.ais_data.lon.toFixed(5)} E`;
                    document.getElementById('coordinates').textContent = coords;
                }
            }
        }
    }
    
    handleCanvasClick(event) {
        if (!this.bboxData || !this.bboxData.frames[this.currentFrame]) return;
        
        const rect = this.canvas.getBoundingClientRect();
        const clickX = event.clientX - rect.left;
        const clickY = event.clientY - rect.top;
        
        // Scale click coordinates to original video dimensions
        const scaleX = this.originalSize[0] / this.displaySize[0];
        const scaleY = this.originalSize[1] / this.displaySize[1];
        const originalX = clickX * scaleX;
        const originalY = clickY * scaleY;
        
        // First check for clicks on more/hide buttons in visible AIS info panels
        const frame = this.bboxData.frames[this.currentFrame];
        const visibleBoxes = frame.boxes.filter(box => this.visibility[box.id]);
        const adjustedBoxes = this.adjustBoxPositions(visibleBoxes, 
            this.displaySize[0] / this.originalSize[0], 
            this.displaySize[1] / this.originalSize[1]);
            
        for (const box of frame.boxes) {
            if (this.visibility[box.id] && box.has_ais && box.ais_data && box.inf_box) {
                const adjustedPos = adjustedBoxes[box.id];
                if (!adjustedPos) continue;
                
                const finalX1 = adjustedPos.x;
                const finalY1 = adjustedPos.y;
                const finalX2 = finalX1 + this.infoBoxParams.width;
                const finalY2 = finalY1 + adjustedPos.height;
                
                // Check if click is within info panel
                if (finalX1 <= clickX && clickX <= finalX2 && finalY1 <= clickY && clickY <= finalY2) {
                    // Calculate button position (centered below MMSI, ensure it fits within box)
                    const lineHeight = this.infoBoxParams.lineHeight;
                    const textPadding = this.infoBoxParams.textPadding;
                    const buttonWidth = Math.min(this.infoBoxParams.buttonWidth, this.infoBoxParams.width - (textPadding * 2));
                    const buttonHeight = this.infoBoxParams.buttonHeight;
                    
                    // Button centered below MMSI text, within box boundaries
                    const buttonX = finalX1 + textPadding + (this.infoBoxParams.width - (textPadding * 2) - buttonWidth) / 2;
                    const buttonY = finalY1 + textPadding + lineHeight + 4;
                    
                    if (clickX >= buttonX && clickX <= buttonX + buttonWidth && 
                        clickY >= buttonY && clickY <= buttonY + buttonHeight) {
                        this.toggleExpanded(box.id);
                        return;
                    }
                }
            }
        }
        
        // Hit test against ship logos
        for (const vesselId in this.logoPositions) {
            const logoPos = this.logoPositions[vesselId];
            if (logoPos.x <= clickX && clickX <= logoPos.x + logoPos.width &&
                logoPos.y <= clickY && clickY <= logoPos.y + logoPos.height) {
                this.toggleVisibility(vesselId);
                return;
            }
        }
    }
    
    toggleVisibility(vesselId) {
        // Toggle info box visibility when ship logo is clicked
        // Default is false (hidden), so undefined or false becomes true (shown)
        if (this.visibility[vesselId] === undefined || this.visibility[vesselId] === false) {
            this.visibility[vesselId] = true; // Show info
        } else {
            this.visibility[vesselId] = false; // Hide info
        }
        this.drawCurrentFrame();
        this.buildVesselList(); // Update list to show current state
    }
    
    toggleExpanded(vesselId) {
        this.expanded[vesselId] = !this.expanded[vesselId];
        this.drawCurrentFrame();
    }
    
    showAllVessels() {
        if (!this.bboxData || !this.bboxData.frames[this.currentFrame]) return;
        
        // Show info for all vessels
        for (const box of this.bboxData.frames[this.currentFrame].boxes) {
            this.visibility[box.id] = true;
        }
        this.drawCurrentFrame();
        this.buildVesselList();
    }
    
    hideAllVessels() {
        if (!this.bboxData || !this.bboxData.frames[this.currentFrame]) return;
        
        // Hide info for all vessels (but boxes remain visible)
        for (const box of this.bboxData.frames[this.currentFrame].boxes) {
            this.visibility[box.id] = false;
        }
        this.selectedVessel = null;
        this.drawCurrentFrame();
        this.buildVesselList();
    }
    
    // Initialize visibility for all vessels (default: hide info)
    initializeVisibility() {
        if (!this.bboxData || !this.bboxData.frames[this.currentFrame]) return;
        
        for (const box of this.bboxData.frames[this.currentFrame].boxes) {
            // Default to hiding info if not already set
            if (this.visibility[box.id] === undefined) {
                this.visibility[box.id] = false;
            }
        }
    }
    
    buildVesselList() {
        if (!this.bboxData || !this.bboxData.frames[this.currentFrame]) return;
        
        const frame = this.bboxData.frames[this.currentFrame];
        const vesselList = document.getElementById('vessel-list');
        const filterType = document.getElementById('vessel-filter').value;
        
        // Clear existing list
        vesselList.innerHTML = '';
        
        // Build vessel map from current frame
        this.vesselMap.clear();
        for (const box of frame.boxes) {
            if (!this.vesselMap.has(box.id)) {
                this.vesselMap.set(box.id, {
                    id: box.id,
                    mmsi: box.has_ais && box.ais_data ? box.ais_data.mmsi : 'N/A',
                    name: `Vessel ${box.id}`,
                    type: this.getVesselType(box),
                    speed: box.has_ais && box.ais_data ? `${box.ais_data.sog.toFixed(1)} kn` : 'N/A',
                    heading: box.has_ais && box.ais_data ? `${box.ais_data.cog.toFixed(1)}°` : 'N/A',
                    distance: 'N/A',
                    status: this.getVesselStatus(box),
                    hasAis: box.has_ais,
                    aisData: box.ais_data
                });
            }
        }
        
        // Filter and display vessels
        const vessels = Array.from(this.vesselMap.values());
        const filteredVessels = filterType === 'all' 
            ? vessels 
            : vessels.filter(v => v.type.toLowerCase() === filterType);
        
        if (filteredVessels.length === 0) {
            vesselList.innerHTML = '<div class="vessel-list-placeholder">No vessels found</div>';
            return;
        }
        
        filteredVessels.forEach(vessel => {
            const item = document.createElement('div');
            item.className = 'vessel-item';
            const isSelected = this.selectedVessel === vessel.id;
            const infoVisible = this.visibility[vessel.id] === true; // Only true if explicitly set
            
            if (isSelected) {
                item.classList.add('selected');
            }
            
            // Add visual indicator for info visibility
            const infoIndicator = infoVisible ? '●' : '○';
            const infoText = infoVisible ? 'Info: ON' : 'Info: OFF';
            
            item.innerHTML = `
                <div class="vessel-item-header">
                    <span class="vessel-mmsi">MMSI: ${vessel.mmsi}</span>
                    <span class="vessel-status ${vessel.status.toLowerCase()}">${vessel.status}</span>
                </div>
                <div class="vessel-details">
                    <div class="vessel-detail-item">
                        <span class="vessel-detail-label">Type</span>
                        <span class="vessel-detail-value">${vessel.type}</span>
                    </div>
                    <div class="vessel-detail-item">
                        <span class="vessel-detail-label">Speed</span>
                        <span class="vessel-detail-value">${vessel.speed}</span>
                    </div>
                    <div class="vessel-detail-item">
                        <span class="vessel-detail-label">Heading</span>
                        <span class="vessel-detail-value">${vessel.heading}</span>
                    </div>
                    <div class="vessel-detail-item">
                        <span class="vessel-detail-label">Distance</span>
                        <span class="vessel-detail-value">${vessel.distance}</span>
                    </div>
                </div>
                <div style="margin-top: 8px; font-size: 10px; color: var(--text-tertiary); text-align: center;">
                    ${infoIndicator} ${infoText} (Click to toggle)
                </div>
            `;
            
            item.addEventListener('click', () => {
                this.selectVessel(vessel.id);
            });
            
            vesselList.appendChild(item);
        });
    }
    
    getVesselType(box) {
        // Placeholder - could be enhanced with actual vessel type detection
        if (box.has_ais && box.ais_data) {
            return 'Cargo'; // Default type
        }
        return 'Unknown';
    }
    
    getVesselStatus(box) {
        if (box.has_ais && box.ais_data) {
            const speed = box.ais_data.sog;
            if (speed < 0.5) return 'Anchored';
            if (speed > 0.5) return 'Moving';
        }
        return 'Unknown';
    }
    
    selectVessel(vesselId) {
        // Toggle info visibility for this vessel
        if (this.visibility[vesselId] === undefined) {
            this.visibility[vesselId] = true;
        } else {
            // Toggle: if info is showing, hide it; if hidden, show it
            this.visibility[vesselId] = !this.visibility[vesselId];
        }
        
        // Update selection state
        this.selectedVessel = this.visibility[vesselId] ? vesselId : null;
        
        this.drawCurrentFrame();
        this.buildVesselList();
    }
    
    handleCanvasHover(event) {
        if (!this.bboxData || !this.bboxData.frames[this.currentFrame]) return;
        
        const rect = this.canvas.getBoundingClientRect();
        const mouseX = event.clientX - rect.left;
        const mouseY = event.clientY - rect.top;
        
        const frame = this.bboxData.frames[this.currentFrame];
        const scaleX = this.displaySize[0] / this.originalSize[0];
        const scaleY = this.displaySize[1] / this.originalSize[1];
        
        // Check if hovering over a vessel (check all boxes, not just visible ones)
        let foundVessel = false;
        let closestBox = null;
        let closestDistance = Infinity;
        
        // Find the closest vessel to the mouse cursor
        for (const box of frame.boxes) {
            const [x1, y1, x2, y2] = box.box;
            const scaledX1 = x1 * scaleX;
            const scaledY1 = y1 * scaleY;
            const scaledX2 = x2 * scaleX;
            const scaledY2 = y2 * scaleY;
            
            // Check if mouse is inside bounding box
            if (mouseX >= scaledX1 && mouseX <= scaledX2 && mouseY >= scaledY1 && mouseY <= scaledY2) {
                // Calculate distance from center to prioritize
                const centerX = (scaledX1 + scaledX2) / 2;
                const centerY = (scaledY1 + scaledY2) / 2;
                const distance = Math.sqrt(Math.pow(mouseX - centerX, 2) + Math.pow(mouseY - centerY, 2));
                
                if (distance < closestDistance) {
                    closestDistance = distance;
                    closestBox = box;
                    foundVessel = true;
                }
            }
        }
        
        if (foundVessel && closestBox) {
            if (this.hoveredVessel !== closestBox.id) {
                this.hoveredVessel = closestBox.id;
                this.showTooltip(event, closestBox);
            } else {
                this.updateTooltipPosition(event);
            }
        } else if (this.hoveredVessel !== null) {
            this.hoveredVessel = null;
            this.hideTooltip();
        }
    }
    
    showTooltip(event, box) {
        const tooltipContent = this.tooltip.querySelector('.tooltip-content');
        
        if (box.has_ais && box.ais_data) {
            // Show AIS data
            const aisData = box.ais_data;
            tooltipContent.innerHTML = `
                <div class="tooltip-title">Vessel ${box.id}</div>
                <div class="tooltip-row">
                    <span class="tooltip-label">MMSI:</span>
                    <span class="tooltip-value">${aisData.mmsi}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">SOG:</span>
                    <span class="tooltip-value">${aisData.sog.toFixed(1)} kn</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">COG:</span>
                    <span class="tooltip-value">${aisData.cog.toFixed(1)}°</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">LAT:</span>
                    <span class="tooltip-value">${aisData.lat.toFixed(5)}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">LON:</span>
                    <span class="tooltip-value">${aisData.lon.toFixed(5)}</span>
                </div>
            `;
        } else {
            // Show basic info for vessels without AIS
            tooltipContent.innerHTML = `
                <div class="tooltip-title">Vessel ${box.id}</div>
                <div class="tooltip-row">
                    <span class="tooltip-label">Status:</span>
                    <span class="tooltip-value">No AIS Data</span>
                </div>
            `;
        }
        
        this.tooltip.style.display = 'block';
        this.updateTooltipPosition(event);
    }
    
    updateTooltipPosition(event) {
        const tooltipRect = this.tooltip.getBoundingClientRect();
        const x = event.clientX + 10;
        const y = event.clientY + 10;
        
        // Adjust if tooltip would go off screen
        const adjustedX = x + tooltipRect.width > window.innerWidth 
            ? event.clientX - tooltipRect.width - 10 
            : x;
        const adjustedY = y + tooltipRect.height > window.innerHeight 
            ? event.clientY - tooltipRect.height - 10 
            : y;
        
        this.tooltip.style.left = adjustedX + 'px';
        this.tooltip.style.top = adjustedY + 'px';
    }
    
    hideTooltip() {
        this.tooltip.style.display = 'none';
    }
    
    drawCurrentFrame() {
        if (!this.bboxData || !this.bboxData.frames[this.currentFrame]) return;
        
        // Clear canvas
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        
        // Draw grid if enabled
        if (this.showGrid) {
            this.drawGrid();
        }
        
        // Always show overlays (blue boxes)
        // Clear logo positions for this frame
        this.logoPositions = {};
        
        const frame = this.bboxData.frames[this.currentFrame];
        const scaleX = this.displaySize[0] / this.originalSize[0];
        const scaleY = this.displaySize[1] / this.originalSize[1];
        
        // Get boxes with visible info (for positioning info boxes)
        const visibleInfoBoxes = frame.boxes.filter(box => this.visibility[box.id] === true);
        const adjustedBoxes = this.adjustBoxPositions(visibleInfoBoxes, scaleX, scaleY);
        
        // Always draw all vessel boxes (bounding boxes always visible)
        for (const box of frame.boxes) {
            this.drawVesselBox(box, scaleX, scaleY, adjustedBoxes);
        }
    }
    
    drawGrid() {
        const gridSize = 50;
        this.ctx.strokeStyle = 'rgba(0, 212, 255, 0.1)';
        this.ctx.lineWidth = 1;
        
        // Vertical lines
        for (let x = 0; x < this.canvas.width; x += gridSize) {
            this.ctx.beginPath();
            this.ctx.moveTo(x, 0);
            this.ctx.lineTo(x, this.canvas.height);
            this.ctx.stroke();
        }
        
        // Horizontal lines
        for (let y = 0; y < this.canvas.height; y += gridSize) {
            this.ctx.beginPath();
            this.ctx.moveTo(0, y);
            this.ctx.lineTo(this.canvas.width, y);
            this.ctx.stroke();
        }
    }
    
    adjustBoxPositions(boxes, scaleX, scaleY) {
        const adjustedPositions = {};
        const spacing = this.infoBoxParams.horizontalSpacing;
        const logoSize = 20;
        const offset = 5;
        const gap = 5;
        
        for (let i = 0; i < boxes.length; i++) {
            const box = boxes[i];
            // Only adjust positions for boxes with visible info (must be explicitly true)
            if (this.visibility[box.id] !== true) continue;
            
            // Calculate logo position (centered horizontally above the box)
            const [x1, y1, x2, y2] = box.box;
            const scaledX1 = x1 * scaleX;
            const scaledY1 = y1 * scaleY;
            const scaledX2 = x2 * scaleX;
            const scaledY2 = y2 * scaleY;
            
            const logoX = (scaledX1 + scaledX2) / 2 - logoSize / 2;
            const logoY = scaledY1 - logoSize - offset;
            
            // Position info box below the ship logo, centered horizontally with bounding box
            const boxCenterX = (scaledX1 + scaledX2) / 2;
            const adjustedX = boxCenterX - this.infoBoxParams.width / 2;
            const adjustedY = logoY + logoSize + gap;
            
            // Calculate dynamic height based on AIS status
            let contentHeight;
            if (box.has_ais && box.ais_data) {
                // Has AIS data - calculate height based on expanded state
                const isExpanded = this.expanded[box.id] || false;
                const lineHeight = this.infoBoxParams.lineHeight;
                const textPadding = this.infoBoxParams.textPadding;
                const buttonHeight = this.infoBoxParams.buttonHeight;
                
                // Calculate height: padding + MMSI line + gap + button + (if expanded: gap + 4 more lines)
                contentHeight = textPadding + lineHeight + 3 + buttonHeight;
                if (isExpanded) {
                    contentHeight += 6 + (lineHeight * 4); // Gap + 4 lines of data
                }
                contentHeight += textPadding;
            } else {
                // No AIS data - smaller box
                const textPadding = this.infoBoxParams.textPadding;
                contentHeight = textPadding + 20 + textPadding;
            }
            
            let finalX = adjustedX;
            
            // Check for overlaps with previously positioned boxes
            for (let j = 0; j < i; j++) {
                const prevBox = boxes[j];
                if (!this.visibility[prevBox.id]) continue;
                
                const prevAdjusted = adjustedPositions[prevBox.id];
                if (!prevAdjusted) continue;
                
                // Check if boxes would overlap horizontally
                const boxRight = finalX + this.infoBoxParams.width;
                const prevBoxRight = prevAdjusted.x + this.infoBoxParams.width;
                
                if (finalX < prevBoxRight + spacing && boxRight > prevAdjusted.x - spacing) {
                    // Move this box to the right of the previous one
                    finalX = prevBoxRight + spacing;
                }
            }
            
            adjustedPositions[box.id] = {
                x: finalX,
                y: adjustedY,
                height: contentHeight
            };
        }
        
        return adjustedPositions;
    }
    
    drawVesselBox(box, scaleX, scaleY, adjustedBoxes = null) {
        // Always draw the bounding box (blue boxes always visible)
        const [x1, y1, x2, y2] = box.box;
        const scaledX1 = x1 * scaleX;
        const scaledY1 = y1 * scaleY;
        const scaledX2 = x2 * scaleX;
        const scaledY2 = y2 * scaleY;
        
        // Use appropriate color: teal for ships with AIS, amber for ships without AIS
        // Highlight selected vessel
        const isSelected = this.selectedVessel === box.id;
        const showInfo = this.visibility[box.id] === true; // Only show if explicitly true (default is false)
        const tealColor = isSelected ? [0, 255, 255] : [0, 212, 255]; // Brighter when selected
        const amberColor = isSelected ? [255, 200, 0] : [255, 167, 38];
        const color = box.has_ais ? tealColor : amberColor;
        
        // Always draw bounding box (blue boxes always visible)
        this.drawCornerBox(scaledX1, scaledY1, scaledX2, scaledY2, color, isSelected);
        
        // Draw ship logo above the bounding box
        const logoPos = this.drawShipLogo(box.id, scaledX1, scaledY1, scaledX2, scaledY2);
        
        // Draw AIS info only if visibility is explicitly true (toggled via ship logo click)
        if (showInfo && box.has_ais && box.ais_data && box.inf_box) {
            this.drawAisInfo(box, scaleX, scaleY, tealColor, adjustedBoxes, logoPos);
        } else if (showInfo && !box.has_ais && box.inf_box) {
            this.drawNoAisInfo(box, scaleX, scaleY, amberColor, adjustedBoxes, logoPos);
        }
    }
    
    drawCornerBox(x1, y1, x2, y2, color, isSelected = false) {
        const thickness = isSelected ? 3 : 2;
        const cornerLength = Math.min((x2 - x1) / 4, (y2 - y1) / 4);
        
        this.ctx.strokeStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
        this.ctx.lineWidth = thickness;
        
        // Draw highlight glow for selected vessel
        if (isSelected) {
            this.ctx.shadowBlur = 10;
            this.ctx.shadowColor = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
        } else {
            this.ctx.shadowBlur = 0;
        }
        
        // Top-left corner
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x1, y1 + cornerLength);
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x1 + cornerLength, y1);
        this.ctx.stroke();
        
        // Top-right corner
        this.ctx.beginPath();
        this.ctx.moveTo(x2, y1);
        this.ctx.lineTo(x2, y1 + cornerLength);
        this.ctx.moveTo(x2, y1);
        this.ctx.lineTo(x2 - cornerLength, y1);
        this.ctx.stroke();
        
        // Bottom-left corner
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y2);
        this.ctx.lineTo(x1, y2 - cornerLength);
        this.ctx.moveTo(x1, y2);
        this.ctx.lineTo(x1 + cornerLength, y2);
        this.ctx.stroke();
        
        // Bottom-right corner
        this.ctx.beginPath();
        this.ctx.moveTo(x2, y2);
        this.ctx.lineTo(x2, y2 - cornerLength);
        this.ctx.moveTo(x2, y2);
        this.ctx.lineTo(x2 - cornerLength, y2);
        this.ctx.stroke();
    }
    
    drawShipLogo(vesselId, x1, y1, x2, y2) {
        if (!this.shipLogo) return null;
        
        // Logo size and positioning
        const logoSize = 20;
        const offset = 5; // Distance above the bounding box
        
        // Calculate logo position (centered horizontally above the box)
        const logoX = (x1 + x2) / 2 - logoSize / 2;
        const logoY = y1 - logoSize - offset;
        
        // Store logo position for click detection
        this.logoPositions[vesselId] = {
            x: logoX,
            y: logoY,
            width: logoSize,
            height: logoSize
        };
        
        // Draw the ship logo
        this.ctx.drawImage(this.shipLogo, logoX, logoY, logoSize, logoSize);
        
        // Return logo center position for connection line
        return {
            centerX: logoX + logoSize / 2,
            centerY: logoY + logoSize / 2
        };
    }
    
    drawAisInfo(box, scaleX, scaleY, color, adjustedBoxes = null, logoPos = null) {
        // Use adjusted position from adjustBoxPositions
        const adjustedPos = adjustedBoxes && adjustedBoxes[box.id];
        if (!adjustedPos) return;
        
        const finalX1 = adjustedPos.x;
        const finalY1 = adjustedPos.y;
        
        const aisData = box.ais_data;
        const isExpanded = this.expanded[box.id] || false;
        
        // Calculate dynamic box size based on content
        const lineHeight = this.infoBoxParams.lineHeight;
        const textPadding = this.infoBoxParams.textPadding;
        const buttonHeight = this.infoBoxParams.buttonHeight;
        
        // Use dynamic width and height
        const finalX2 = finalX1 + this.infoBoxParams.width;
        const finalY2 = finalY1 + adjustedPos.height;
        
        // Draw connection line from ship logo to info box (if logo position is available)
        if (logoPos) {
            const infoBoxCenterX = (finalX1 + finalX2) / 2;
            const infoBoxTopY = finalY1;
            
            this.ctx.strokeStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
            this.ctx.lineWidth = 2;
            this.ctx.beginPath();
            this.ctx.moveTo(logoPos.centerX, logoPos.centerY);
            this.ctx.lineTo(infoBoxCenterX, infoBoxTopY);
            this.ctx.stroke();
        }
        
        // Draw translucent background for better readability
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.75)'; // Dark translucent background
        this.ctx.fillRect(finalX1, finalY1, finalX2 - finalX1, finalY2 - finalY1);
        
        // Draw info panel border
        this.ctx.strokeStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
        this.ctx.lineWidth = 2;
        this.ctx.strokeRect(finalX1, finalY1, finalX2 - finalX1, finalY2 - finalY1);
        
        // Draw AIS data text with larger, bolder, darker font
        this.ctx.fillStyle = '#ffffff'; // White text for contrast against dark background
        this.ctx.font = 'bold 13px Arial';
        this.ctx.textBaseline = 'top';
        let y = finalY1 + textPadding;
        
        // Always show MMSI (with proper spacing)
        const mmsiText = `MMSI: ${aisData.mmsi}`;
        // Check if text fits, if not, truncate or use smaller font
        const maxTextWidth = this.infoBoxParams.width - (textPadding * 2);
        this.ctx.fillText(mmsiText, finalX1 + textPadding, y);
        y += lineHeight;
        
        // Draw more/hide button below MMSI (centered, ensure it fits within box)
        const buttonWidth = Math.min(this.infoBoxParams.buttonWidth, this.infoBoxParams.width - (textPadding * 2));
        let buttonX = finalX1 + textPadding + (this.infoBoxParams.width - (textPadding * 2) - buttonWidth) / 2;
        const buttonY = y + 3; // Small gap after MMSI
        
        // Ensure button stays within box bounds
        if (buttonX + buttonWidth > finalX2 - textPadding) {
            // Adjust button position if it would overflow
            const adjustedButtonX = finalX2 - textPadding - buttonWidth;
            if (adjustedButtonX >= finalX1 + textPadding) {
                buttonX = adjustedButtonX;
            }
        }
        
        // Button background with better visibility
        this.ctx.fillStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, 0.4)`;
        this.ctx.fillRect(buttonX, buttonY, buttonWidth, buttonHeight);
        
        // Button border
        this.ctx.strokeStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
        this.ctx.lineWidth = 1.5;
        this.ctx.strokeRect(buttonX, buttonY, buttonWidth, buttonHeight);
        
        // Button text (centered vertically and horizontally)
        this.ctx.fillStyle = '#ffffff';
        this.ctx.font = 'bold 11px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        const buttonText = isExpanded ? 'Hide' : 'More';
        this.ctx.fillText(buttonText, buttonX + buttonWidth / 2, buttonY + buttonHeight / 2);
        this.ctx.textAlign = 'left';
        this.ctx.textBaseline = 'top';
        
        // Show additional info below button only if expanded
        if (isExpanded) {
            y = buttonY + buttonHeight + 6; // Position below button with spacing
            this.ctx.fillStyle = '#ffffff';
            this.ctx.font = 'bold 13px Arial';
            this.ctx.textBaseline = 'top';
            
            // Draw each line with proper spacing and check for overflow
            const lines = [
                `SOG: ${aisData.sog}`,
                `COG: ${aisData.cog}`,
                `LAT: ${aisData.lat}`,
                `LON: ${aisData.lon}`
            ];
            
            for (const line of lines) {
                this.ctx.fillText(line, finalX1 + textPadding, y);
                y += lineHeight;
            }
        }
    }
    
    drawNoAisInfo(box, scaleX, scaleY, color, adjustedBoxes = null, logoPos = null) {
        // Use adjusted position from adjustBoxPositions
        const adjustedPos = adjustedBoxes && adjustedBoxes[box.id];
        if (!adjustedPos) return;
        
        const finalX1 = adjustedPos.x;
        const finalY1 = adjustedPos.y;
        
        // Calculate dynamic box size for NO AIS (smaller box)
        const textPadding = this.infoBoxParams.textPadding;
        const contentHeight = textPadding + 25 + textPadding; // Text height + padding (increased for 16px font)
        
        // Use dynamic width and height
        const finalX2 = finalX1 + this.infoBoxParams.width;
        const finalY2 = finalY1 + contentHeight;
        
        // Draw connection line from ship logo to info box (if logo position is available)
        if (logoPos) {
            const infoBoxCenterX = (finalX1 + finalX2) / 2;
            const infoBoxTopY = finalY1;
            
            this.ctx.strokeStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
            this.ctx.lineWidth = 2;
            this.ctx.beginPath();
            this.ctx.moveTo(logoPos.centerX, logoPos.centerY);
            this.ctx.lineTo(infoBoxCenterX, infoBoxTopY);
            this.ctx.stroke();
        }
        
        // Draw translucent background for better readability
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.75)'; // Dark translucent background
        this.ctx.fillRect(finalX1, finalY1, finalX2 - finalX1, finalY2 - finalY1);
        
        // Draw info panel border
        this.ctx.strokeStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
        this.ctx.lineWidth = 2;
        this.ctx.strokeRect(finalX1, finalY1, finalX2 - finalX1, finalY2 - finalY1);
        
        // Draw "NO AIS" text with larger, bolder, darker font
        this.ctx.fillStyle = '#ffffff'; // White text for contrast
        this.ctx.font = 'bold 16px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        this.ctx.fillText('NO AIS', (finalX1 + finalX2) / 2, (finalY1 + finalY2) / 2);
        this.ctx.textAlign = 'left';
        this.ctx.textBaseline = 'top';
    }
    
    // updateStatus(message) {
    //     document.getElementById('status').textContent = message;
    // }
}

// Initialize the application when the page loads
document.addEventListener('DOMContentLoaded', () => {
    new VesselTracker();
});
