let currentImages = [];
let currentIndex = 0;
let currentDirectory = '';
let currentImage = null;

// Constants for virtual scrolling
const THUMBNAIL_WIDTH = 100;
const THUMBNAIL_MARGIN = 10;
const BUFFER_SIZE = 20; // Number of images to render before/after visible area

const API_BASE_URL = 'http://192.168.10.153:5000';


// 曝光范围表
const exposureTable = {
    '0': { // 深黑
        '0': [45, 75],  // 反光
        '1': [45, 75],  // 漫反射
        '3': [45, 75]   // 透明
    },
    '4': { // 深灰
        '0': [45, 75],  // 反光
        '1': [20, 45],  // 漫反射
        '3': [45, 75]   // 透明
    },
    '1': { // 浅色
        '0': [45, 75],  // 反光
        '1': [0, 20],   // 漫反射
        '3': [45, 75]   // 透明
    },
    '3': { // 暖色
        '0': [45, 75],  // 反光
        '1': [20, 45],  // 漫反射
        '3': [45, 75]   // 透明
    }
};


let virtualScroll = {
    startIndex: 0,
    endIndex: 0,
    lastScrollLeft: 0
};

// URL hash 管理函数
function updateUrlHash(directory, fileName) {
    const hashData = {directory, fileName};
    window.location.hash = encodeURIComponent(JSON.stringify(hashData));
}

function getHashData() {
    try {
        if (window.location.hash) {
            return JSON.parse(decodeURIComponent(window.location.hash.slice(1)));
        }
    } catch (e) {
        console.error('Hash parsing error:', e);
    }
    return null;
}

// 转换UTC时间到本地时间
function convertToLocalTime(utcTimeString) {
    if (!utcTimeString) return '';
    const date = new Date(utcTimeString + " UTC+0");
    return date.toLocaleString();
}


// 添加IntersectionObserver相关代码
const imageObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            const img = entry.target;
            const dataSrc = img.getAttribute('data-src');
            if (dataSrc) {
                img.src = dataSrc;
                img.classList.add('loaded');
                img.removeAttribute('data-src');
                observer.unobserve(img);
            }
        }
    });
}, {
    root: null,
    rootMargin: '50px',
    threshold: 0.1
});

// 显示加载遮罩
function showLoading() {
    $('.loading-overlay').css('display', 'flex');
}

// 隐藏加载遮罩
function hideLoading() {
    $('.loading-overlay').css('display', 'none');
}

function refreshDatabase() {
    if (!confirm('确定要刷新数据库吗？这将重新扫描所有图片。')) return;

    showLoading();
    $.post(API_BASE_URL + '/api/refresh')
        .done(function (response) {
            // simpleAlert.alert('数据库刷新成功');
            loadDirectories();
            if (currentDirectory) {
                loadImages(currentDirectory);
            }
        })
        .fail(function (error) {
            simpleAlert.alert('数据库刷新失败：' + error.responseText);
        })
        .always(hideLoading);
}

function loadDirectories() {
    showLoading();
    currentImage = null;
    $.get(API_BASE_URL + '/api/directories')
        .done(function (directories) {
            directories.sort();
            const select = $('#directorySelect');
            select.empty().append('<option value="">选择目录...</option>');
            directories.forEach(dir => {
                select.append(`<option value="${dir}">${dir}</option>`);
            });

            // 检查URL hash中是否有目录和文件信息
            const hashData = getHashData();
            if (hashData && hashData.directory) {
                currentDirectory = hashData.directory;
                $('#directorySelect').val(currentDirectory);
                loadImages(currentDirectory);
            }

        })
        .fail(function (error) {
            simpleAlert.alert('加载目录失败：' + error.responseText);
        })
        .always(hideLoading);
}

// 优化loadImages函数，减少初始加载的数据量
function loadImages(directory) {

    currentImage = null;
    // 清空当前图片
    $('#mainImage').attr('src', '');
    // 清空表单
    $('#annotationForm')[0].reset();

    showLoading();
    $.get(API_BASE_URL + `/api/images?directory=${directory}`)
        .done(function (images) {
            currentImages = images;
            currentIndex = 0;

            // 检查是否有需要加载的特定图片
            const hashData = getHashData();
            console.log('hashData:', hashData);
            if (hashData && hashData.fileName) {
                const index = images.findIndex(img => img.fileName === hashData.fileName);
                if (index !== -1) {
                    currentIndex = index;
                }
            }


            updateGallery(true);
            if (images.length > 0) {
                loadImage(currentIndex);
            }
        })
        .fail(function (error) {
            simpleAlert.alert('加载图片失败：' + error.responseText);
        })
        .always(hideLoading);
}

function updateGallery(force = false) {
    const gallery = $('#imageGallery');
    const galleryInner = $('#galleryInner');

    // Set total width for scrolling
    const totalWidth = currentImages.length * (THUMBNAIL_WIDTH + THUMBNAIL_MARGIN);
    galleryInner.width(totalWidth);

    // Initial render of visible images
    updateVisibleImages(force);

    // Optimize scroll handler with requestAnimationFrame
    let ticking = false;
    gallery.off('scroll').on('scroll', function () {
        if (!ticking) {
            window.requestAnimationFrame(function () {
                updateVisibleImages(force);
                ticking = false;
            });
            ticking = true;
        }
    });
}

function updateVisibleImages(force = false) {
    const gallery = $('#imageGallery');
    const galleryInner = $('#galleryInner');
    const scrollLeft = gallery.scrollLeft();
    const viewportWidth = gallery.width();

    const prettyName = {
        'category': {
            0: '活体人脸',
            1: '活体人体',
            3: '一般物品'
        },
        'material': {
            0: '反光',
            1: '漫反射',
            3: '透明(>50%)'
        },
        'features': {
            0: '特征不明显',
            1: '显著但有歧义',
            2: '非常显著'
        },
        'color': {
            0: '深黑',
            4: '深灰',
            1: '浅色',
            3: '暖色'
        },
        'marker': {
            0: '无标记点',
            1: '有标记点'
        }
    }


    // Calculate visible range
    const startIndex = Math.max(0, Math.floor(scrollLeft / (THUMBNAIL_WIDTH + THUMBNAIL_MARGIN)) - BUFFER_SIZE);
    const endIndex = Math.min(
        currentImages.length - 1,
        Math.ceil((scrollLeft + viewportWidth) / (THUMBNAIL_WIDTH + THUMBNAIL_MARGIN)) + BUFFER_SIZE
    );

    // Only update if visible range has changed
    if (force || startIndex !== virtualScroll.startIndex || endIndex !== virtualScroll.endIndex) {
        virtualScroll.startIndex = startIndex;
        virtualScroll.endIndex = endIndex;

        // Clear existing images
        galleryInner.empty();


        // Render visible images
        for (let i = startIndex; i <= endIndex; i++) {
            const image = currentImages[i];

            const $ele = $(
                `<div class="inner-div ${currentIndex === i ? 'active' : ''}" 
                     style="position:absolute; left:${i * (THUMBNAIL_WIDTH + THUMBNAIL_MARGIN)}px;">
                    <img src="${image.base64}" alt="${image.fileName}"/>
                    <div class="image-info">
                        <table class="info-table">
                            <tr>
                                <td>分类</td>
                                <td>${prettyName['category'][image.category] ?? '分类未填'}</td>
                            </tr>
                            <tr>
                                <td>几何特征</td>
                                <td>${prettyName['features'][image.features] ?? '特征未填'}</td>
                            </tr>
                            <tr>
                                <td>材质</td>
                                <td>${prettyName['material'][image.material] ?? '材质未填'}</td>
                            </tr>
                            <tr>
                                <td>表面颜色</td>
                                <td>${prettyName['color'][image.color] ?? '颜色未填'}</td>
                            </tr>
                            <tr>
                                <td>曝光</td>
                                <td>曝光${image.deepCamExposure ?? '未填'}%</td>
                            </tr>
                            <tr>
                                <td>标记点</td>
                                <td>${prettyName['marker'][image.marker] ?? '标记点未填'}</td>
                            </tr>
                            <tr>
                                <td>更新时间</td>
                                <td>${image.update_time}</td>
                            </tr>
                            <tr>
                                <td>文件标识</td>
                                <td>${image.fileName}</td>
                            </tr>
                        </table>
                    </div>
                </div>`);
            $ele.on('click', () => {
                loadImage(i)
            })

            galleryInner.append($ele);
        }
    } else {
        // 只更新active状态
        galleryInner.find('.inner-div').removeClass('active');
        const activeImgIndex = currentIndex - startIndex;
        if (activeImgIndex >= 0 && activeImgIndex <= (endIndex - startIndex)) {
            galleryInner.find('.inner-div').eq(activeImgIndex).addClass('active');
        }
    }

    // 仅在用户主动切换图片时滚动到可见区域
    if (virtualScroll.lastScrollLeft !== scrollLeft) {
        virtualScroll.lastScrollLeft = scrollLeft;
        return;
    }

    // 确保当前图片可见（仅在主动切换图片时）
    const activePosition = currentIndex * (THUMBNAIL_WIDTH + THUMBNAIL_MARGIN);
    if (activePosition < scrollLeft || activePosition > scrollLeft + viewportWidth - THUMBNAIL_WIDTH) {
        gallery.animate({
            scrollLeft: activePosition - (viewportWidth / 2) + (THUMBNAIL_WIDTH / 2)
        }, 300);
    }
}

function loadImage(index) {
    if (index < 0 || index >= currentImages.length) return;

    showLoading();
    currentIndex = index;
    const fileName = currentImages[index].fileName;
    $('#annotationForm')[0].reset();

    $.ajax({
        url: API_BASE_URL + `/api/image/${encodeURIComponent(fileName)}?directory=${currentDirectory}`,
        method: 'GET',
        contentType: 'application/json',
        responseType: "json"
    }).done((data) => {
        currentImage = data;
        if (data.marker !== 0 && data.marker !== 1) {
            data.marker = 0;
        }
        $('#mainImage').attr('src', `${currentImages[index].base64}?v=${Math.random()}`);

        $('#filename').text(fileName);
        $('#update_time').text(convertToLocalTime(data['update_time']));
        $(`input[name=category][value=${data.category}]`).prop('checked', true);
        $(`input[name=material][value=${data.material}]`).prop('checked', true);
        $(`input[name=features][value=${data.features}]`).prop('checked', true);
        $('input[name=featuresScore]').val(data.featuresScore ?? 0);
        // $('#featuresScoreValue').text(data.featuresScore ?? 0);
        $(`input[name=color][value=${data.color}]`).prop('checked', true);
        $('input[name=deepCamExposure]').val(data.deepCamExposure ?? 1);
        $('#deepCamExposureValue').text(data.deepCamExposure ?? 1);
        $(`input[name=marker][value=${data.marker}]`).prop('checked', true);

        $('#exposureRange').text('')


        // 更新URL hash
        updateUrlHash(currentDirectory, fileName);

        updateGallery();
    }).fail((error) => {
        simpleAlert.alert('加载图片失败：' + error.responseText);
    }).always(hideLoading);
}

function saveCurrentImage() {
    const image = currentImages[currentIndex];
    if (!image) {
        simpleAlert.alert("当前图片不存在，请刷新页面重新加载");
        return;
    }
    showLoading();
    const formData = {
        category: parseInt($('input[name=category]:checked').val()),
        material: parseInt($('input[name=material]:checked').val()),
        features: parseInt($('input[name=features]:checked').val()),
        featuresScore: -1,
        color: parseInt($('input[name=color]:checked').val()),
        deepCamExposure: parseInt($('input[name=deepCamExposure]').val()),
        marker: parseInt($('input[name=marker]:checked').val())
    };

    return $.ajax({
        url: API_BASE_URL + `/api/image/${image.fileName}?directory=${currentDirectory}`,
        method: 'PUT',
        contentType: 'application/json',
        data: JSON.stringify(formData)
    }).always(hideLoading);
}

function deleteImage() {
    if (!confirm('确定要删除这张图片吗？')) return;

    showLoading();
    const image = currentImages[currentIndex];
    $.ajax({
        url: API_BASE_URL + `/api/image/${image.fileName}?directory=${currentDirectory}`,
        method: 'DELETE'
    })
        .done(function () {
            currentImages.splice(currentIndex, 1);
            if (currentIndex >= currentImages.length) {
                currentIndex = currentImages.length - 1;
            }
            updateGallery();
            if (currentImages.length > 0) {
                loadImage(currentIndex);
            } else {
                $('#mainImage').attr('src', '');
            }
        })
        .fail(function (error) {
            simpleAlert.alert('删除失败：' + error.responseText);
        })
        .always(hideLoading);
}

function previousImage() {
    if (currentIndex > 0) {
        loadImage(currentIndex - 1);
    }
}

function nextImage() {
    if (currentIndex < currentImages.length - 1) {
        currentIndex++;
        loadImage(currentIndex);
    }
}

function saveAndNext() {
    saveCurrentImage()
        .done(function () {
            nextImage();
        })
        .fail(function (error) {
            simpleAlert.alert('保存失败：' + error.responseText);
        });
}

// 清理资源的函数
function cleanup() {
    imageObserver.disconnect();
}

// 显示原图
function showOriginalImage() {
    if (!currentImage) {
        simpleAlert.alert("无可用图片");
        return;
    }
    document.getElementById('mainImage').src = currentImage.base64;
    // 按钮状态切换
    $('#showGrayImage').show();
    $('#showOriginalImage').hide();

}

// 把当前图片转换为灰度图
function showGrayImage() {
    if (!currentImage) {
        simpleAlert.alert("无可用图片");
        return;
    }

    const img = document.getElementById('mainImage');
    const canvas = document.getElementById('mainGrayImage');
    const ctx = canvas.getContext('2d');

    // 确保图片已加载
    if (img.complete) {
        processImage();
    } else {
        img.onload = processImage;
    }

    function processImage() {
        // 设置canvas尺寸与图片相同
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;

        // 在canvas上绘制原始图片
        ctx.drawImage(img, 0, 0);

        // 获取图像数据
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imageData.data;

        // 转换为灰度
        for (let i = 0; i < data.length; i += 4) {
            const gray = (data[i] + data[i + 1] + data[i + 2]) / 3;
            data[i] = gray;     // R
            data[i + 1] = gray; // G
            data[i + 2] = gray; // B
        }

        // 将处理后的图像数据放回canvas
        ctx.putImageData(imageData, 0, 0);

        // 将canvas的内容转换为图片URL并显示
        img.src = canvas.toDataURL();

        // 按钮状态切换
        $('#showGrayImage').hide();
        $('#showOriginalImage').show();
    }
}

// 在页面卸载时清理资源
window.addEventListener('beforeunload', cleanup);


$(document).ready(function () {
    loadDirectories();


    $('#directorySelect').change(function () {
        currentDirectory = $(this).val();
        console.log('currentDirectory:', currentDirectory);
        if (currentDirectory) {
            updateUrlHash(currentDirectory, null)
            loadImages(currentDirectory);
        }

    });

    // $('input[name=featuresScore]').on('input', function () {
    //     $('#featuresScoreValue').text($(this).val());
    // });

    $('input[name=deepCamExposure]').on('input', function () {
        $('#deepCamExposureValue').text($(this).val());
    });

    // 添加材质和表面颜色的监听
    $('input[name=material]').change(function () {
        const material = parseInt($(this).val());

    });

    // 添加快捷键支持
    $(document).keydown(function (e) {
        if (e.ctrlKey && e.key === 's') {
            e.preventDefault(); // 阻止浏览器默认的保存行为
            saveAndNext();
        }
    });
    // 左右键切换图片
    $(document).keydown(function (e) {
        if (e.key === 'ArrowLeft') {
            previousImage();
        } else if (e.key === 'ArrowRight') {
            nextImage();
        }
    });

    // 监听材质和表面颜色变化
    $('input[name="material"], input[name="color"]').on('change', function () {
        const material = $('input[name="material"]:checked').val();
        const color = $('input[name="color"]:checked').val();

        if (material && color) {
            const range = exposureTable[color][material];
            if (range) {
                const min = range[0];
                const max = range[1];
                const mid = Math.round((min + max) / 2);

                // 更新深度相机曝光值和显示的范围
                $('input[name="deepCamExposure"]').val(mid);
                $('#deepCamExposureValue').text(mid);
                $('#exposureRange').text(`当前区间: ${min}-${max}`);
            }
        } else {
            $('#exposureRange').text('当前区间: 未选择');
        }
    });

    // 更新滑块值的显示
    $('input[name="deepCamExposure"]').on('input', function () {
        const value = $(this).val();
        $('#deepCamExposureValue').text(value);
    });


    // 文件上传处理
    document.getElementById('imageUpload').addEventListener('change', async function (e) {
        if (!e.target.files.length) return;

        const file = e.target.files[0];
        const formData = new FormData();
        formData.append('file', file);
        formData.append('directory', $('#directorySelect').val());

        showLoading();
        try {
            const response = await fetch('/upload', {
                method: 'POST',
                body: formData
            });

            const result = await response.json();
            if (result.error) {
                simpleAlert.alert('错误' + result.error);
                return;
            }

            console.log('result:', result);

            // 刷新图片列表并显示新上传的图片、
            // 保存hash
            currentDirectory = result.directory;
            updateUrlHash(currentDirectory, result.fileName);
            await loadImages(currentDirectory);

        } catch (error) {
            simpleAlert.alert('错误: 上传失败：' + error.message);
        } finally {
            hideLoading();
        }
    });

});


// 裁剪主体
async function cropObject() {
    showLoading();
    try {
        const response = await fetch('/crop-object', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                fileName: currentImage.fileName,
                directory: currentImage.directory
            })
        });

        const result = await response.json();
        if (result.error) {
            simpleAlert.alert('错误' + result.error);
            return;
        }

        // 重新加载图片
        // document.getElementById('mainImage').src = currentImage + '?t=' + new Date().getTime();
        loadImages(currentDirectory);
        simpleAlert.alert('成功' + '主体检测完成');
    } catch (error) {
        simpleAlert.alert('错误' + '检测失败：' + error.message);
    } finally {
        hideLoading();
    }
}



// 检测主体
async function detectObject() {
    showLoading();
    try {
        const response = await fetch('/detect-object', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                fileName: currentImage.fileName,
                directory: currentImage.directory
            })
        });

        const result = await response.json();
        if (result.error) {
            simpleAlert.alert('错误' + result.error);
            return;
        }
        const img = document.getElementById('mainImage');
        const canvas = document.getElementById('mainGrayImage');
        const ctx = canvas.getContext('2d');

        // 确保图片已加载
        if (img.complete) {
            processImage();
        } else {
            img.onload = processImage;
        }

        function processImage() {
            // 设置canvas尺寸与图片相同
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;

            // 在canvas上绘制原始图片
            ctx.drawImage(img, 0, 0);
            // 绘制蓝色矩形框
            ctx.strokeStyle = 'blue';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.rect(result.left, result.top, result.width, result.height);
            ctx.stroke();

            console.log('绘制完成 result:', result)

            // 获取图像数据
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)

            // 将canvas的内容转换为图片URL并显示
            img.src = canvas.toDataURL();

        }



    } catch (error) {
        simpleAlert.alert('错误' + '检测失败：' + error.message);
    } finally {
        hideLoading();
    }
}


// AI识别
async function aiRecognize() {
    const currentImage = document.getElementById('mainImage').src;
    if (!currentImage) {
        simpleAlert.alert('提示' + '请先选择图片');
        return;
    }

    showLoading();
    try {
        const response = await fetch('/ai-recognize', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                imageUrl: currentImage
            })
        });


        const result = await response.json();
        if (result.error) {
            simpleAlert.alert('错误' + result.error);
            return;
        }

        // 先清空表单
        $('#annotationForm')[0].reset();


        // 更新表单值
        document.querySelector(`input[name="category"][value="${result.category}"]`).checked = true;
        document.querySelector(`input[name="material"][value="${result.material}"]`).checked = true;
        document.querySelector(`input[name="features"][value="${result.features}"]`).checked = true;
        document.querySelector(`input[name="color"][value="${result.color}"]`).checked = true;
        document.querySelector(`input[name="marker"][value="${result.marker}"]`).checked = true;
        // 计算曝光值
        $('input[name="material"]').change();


        simpleAlert.alert('成功' + '识别完成，请注意保存！');
    } catch (error) {
        simpleAlert.alert('错误' + '识别失败：' + error.message);
        console.error(error)
    } finally {
        hideLoading();
    }
}