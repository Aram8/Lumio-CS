document.addEventListener('DOMContentLoaded', () => {
    // 1. Copy Email to Clipboard Feature
    const emailCard = document.getElementById('email-card');
    const toast = document.getElementById('toast');
    let toastTimeout;

    emailCard.addEventListener('click', async () => {
        const email = emailCard.getAttribute('data-email');
        
        try {
            await navigator.clipboard.writeText(email);
            showToast();
        } catch (err) {
            console.error('Failed to copy text: ', err);
            // Fallback for older browsers
            const textArea = document.createElement('textarea');
            textArea.value = email;
            document.body.appendChild(textArea);
            textArea.select();
            try {
                document.execCommand('copy');
                showToast();
            } catch (err) {
                console.error('Fallback copy failed', err);
            }
            document.body.removeChild(textArea);
        }
    });

    // Handle Keyboard Accessibility for Email Card
    emailCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            emailCard.click();
        }
    });

    function showToast() {
        toast.classList.add('show');
        
        // Change tooltip text temporarily
        const tooltip = emailCard.querySelector('.tooltip');
        const originalText = tooltip.textContent;
        tooltip.textContent = 'Copied!';
        
        clearTimeout(toastTimeout);
        toastTimeout = setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => {
                tooltip.textContent = originalText;
            }, 300);
        }, 3000);
    }

    // 2. Contact Form Handling
    const contactForm = document.getElementById('contact-form');
    const submitBtn = contactForm.querySelector('.submit-btn');
    
    contactForm.addEventListener('submit', (e) => {
        // If the action contains YOUR_FORM_ID, we prevent default so it doesn't navigate to a broken URL
        const action = contactForm.getAttribute('action');
        
        if (action.includes('YOUR_FORM_ID')) {
            e.preventDefault();
            
            // Visual feedback of simulated sending
            const btnText = submitBtn.querySelector('span');
            const originalBtnText = btnText.textContent;
            
            submitBtn.style.opacity = '0.7';
            btnText.textContent = 'Sending...';
            
            setTimeout(() => {
                submitBtn.style.opacity = '1';
                submitBtn.style.background = 'var(--primary)';
                btnText.textContent = 'Message Sent!';
                contactForm.reset();
                
                setTimeout(() => {
                    submitBtn.style.background = 'var(--text-main)';
                    btnText.textContent = originalBtnText;
                }, 3000);
            }, 1000);
            
            console.log('Form submission intercepted because Formspree ID is not set.');
            // Update toast to show info
            toast.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg> Message saved (Set Formspree ID to enable emails)`;
            toast.classList.add('show');
            
            setTimeout(() => {
                toast.classList.remove('show');
                // Reset toast text
                setTimeout(() => {
                    toast.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> Email copied to clipboard!`;
                }, 400);
            }, 4000);
        }
        // If they changed YOUR_FORM_ID to a real one, it will just submit natively and go to Formspree thank you page.
    });
});
